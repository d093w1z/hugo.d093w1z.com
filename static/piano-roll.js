(function(){
  const MidiWriter = window.MidiWriter;

  // ============================================================
  // Constants
  // ============================================================
  const octaves = [5,4,3];
  const noteNames = ['B','A#','A','G#','G','F#','F','E','D#','D','C#','C'];
  const semitoneOf = {C:0,'C#':1,D:2,'D#':3,E:4,F:5,'F#':6,G:7,'G#':8,A:9,'A#':10,B:11};
  const notes = [];
  octaves.forEach(oct => noteNames.forEach(n => notes.push(n+oct)));
  const ROWS = notes.length;   // 36
  const ROW_H = 16;            // fixed, zoom never touches this
  const STEP = '16n';
  const STEPS_PER_BAR = 16;
  const TICKS_PER_16TH = 32;   // MidiWriter default TPQ=128 -> 16th = 32 ticks
  const VEL_LANE_H = 60;
  const HISTORY_LIMIT = 100;
  const BAR_CHOICES = [2,4,8,16];
  const SAVE_KEY = 'pianoRollV2', AUTOSAVE_KEY = 'pianoRollV2.auto';

  const SCALES = {
    major:[0,2,4,5,7,9,11], minor:[0,2,3,5,7,8,10],
    dorian:[0,2,3,5,7,9,10], mixolydian:[0,2,4,5,7,9,10],
    pentatonic:[0,2,4,7,9], blues:[0,3,5,6,7,10],
    harmonicMinor:[0,2,3,5,7,8,11], melodicMinor:[0,2,3,5,7,9,11]
  };
  const CHORDS = {
    major:[0,4,7], minor:[0,3,7], dom7:[0,4,7,10], maj9:[0,4,7,11,14],
    sus4:[0,5,7], dim:[0,3,6], aug:[0,4,8], power:[0,7]
  };

  // ============================================================
  // Document state (everything that gets saved/undone)
  // ============================================================
  const doc = {
    bars: 4,
    cols: 4*STEPS_PER_BAR,
    cellW: 16,             // the only thing the zoom slider changes
    notes: [],             // {id,row,col,len,vel,muted,selected}
    nextId: 1,
  };
  let tool = 'draw';
  let history = [], future = [], futureBeforePush = [];
  let clipboard = [];

  // Playback runtime state, kept separate from the editable document.
  const playback = {
    playing: false,
    run: 0,                // bumped on every play/stop so stale async callbacks can bail out
    step: 0,
    startStep: 0,          // set by clicking the ruler
    scheduledEvent: null,
  };

  // ============================================================
  // DOM refs
  // ============================================================
  const pianoEl = document.getElementById('piano');
  const rollEl = document.getElementById('piano-roll');
  const rollContainerEl = document.getElementById('piano-roll-container');
  const mainContainerEl = document.getElementById('main-container');
  const rulerEl = document.getElementById('ruler');
  const velLaneEl = document.getElementById('velocity-lane');
  const marqueeEl = document.getElementById('marquee');
  const subline = document.getElementById('subline');
  const playheadEl = document.getElementById('playhead');
  const statusEl = document.getElementById('status');
  const bpmEl = document.getElementById('bpm');
  const instrumentEl = document.getElementById('instrument');
  const barsEl = document.getElementById('bars');
  const rowEls = [];            // one element per pitch; grid lines are CSS gradients
  const noteEls = new Map();    // note id -> element

  // ============================================================
  // Small geometry / data helpers
  // ============================================================
  function pitchClass(row){ return semitoneOf[notes[row].replace(/\d+$/,'')]; }
  function isBlack(row){ return notes[row].includes('#'); }
  function clampRow(r){ return Math.max(0, Math.min(ROWS-1, r)); }
  function clampCol(c){ return Math.max(0, Math.min(doc.cols-1, c)); }
  function clampLen(col, len){ return Math.max(1, Math.min(len, doc.cols-col)); }
  function snapStepsVal(){ return parseInt(document.getElementById('snap').value,10); }
  function snapCol(c, bypass){
    const s = snapStepsVal();
    if(bypass || !s) return clampCol(c);
    return clampCol(Math.round(c/s)*s);
  }
  // Start of the snap cell under the pointer. Rounding here would put a new
  // note in the next cell when clicking the right half of a snap unit.
  function snapColDown(c, bypass){
    const s = snapStepsVal();
    return bypass || !s ? c : Math.floor(c/s)*s;
  }
  function getBpm(){ return Math.max(30, Math.min(300, parseInt(bpmEl.value,10) || 120)); }
  function setStatus(msg){ statusEl.textContent = msg; }
  function clone(arr){ return JSON.parse(JSON.stringify(arr)); }
  function overlaps(a,b){ return a.col<b.col+b.len && a.col+a.len>b.col; }
  function velColor(v){
    const t = v/127;
    const g = Math.round(70 + t*(255-70));
    return `rgb(0,${g},0)`;
  }

  // Remove any OTHER note whose [col,col+len) range overlaps this row/range.
  function clearOverlap(row, col, len, excludeId){
    doc.notes = doc.notes.filter(n => n.id===excludeId || !(n.row===row && col < n.col+n.len && col+len > n.col));
  }

  function deselectAll(){ doc.notes.forEach(n=>n.selected=false); }
  function renderAll(){ renderNotes(); renderVel(); scheduleAutosave(); }

  // ============================================================
  // History (undo/redo)
  // ============================================================
  function snapshot(){ return {bars:doc.bars, notes:clone(doc.notes)}; }
  function restore(s){
    doc.notes = s.notes;
    if(s.bars!==doc.bars) setBars(s.bars);
    else renderAll();
  }
  function pushHistory(){
    setStatus(''); // a new edit makes the last message stale
    history.push(snapshot());
    if(history.length>HISTORY_LIMIT) history.shift();
    futureBeforePush = future;
    future = [];
  }
  // A click that only selects a note shouldn't cost an undo step or the redo stack.
  function dropNoopHistory(){
    const bare = ns => JSON.stringify(ns.map(n=>({...n, selected:false})));
    const last = history[history.length-1];
    if(last && last.bars===doc.bars && bare(last.notes)===bare(doc.notes)){
      history.pop();
      future = futureBeforePush;
    }
  }
  function undo(){
    if(!history.length) return;
    future.push(snapshot());
    restore(history.pop());
  }
  function redo(){
    if(!future.length) return;
    history.push(snapshot());
    restore(future.pop());
  }
  // Runs a mutation as one undoable step and re-renders once it's done.
  function commit(mutator){
    pushHistory();
    mutator();
    renderAll();
  }

  // ============================================================
  // Static grid construction (rebuilt only on init / bar-count change)
  // ============================================================
  function buildKeysAndGrid(){
    pianoEl.innerHTML='';
    rowEls.forEach(r=>r.remove());
    rowEls.length = 0;

    for(let r=0;r<ROWS;r++){
      const key = document.createElement('div');
      key.className = 'key ' + (isBlack(r)?'black':'');
      key.textContent = notes[r];
      key.addEventListener('pointerdown', e=>{
        key.releasePointerCapture(e.pointerId); // lets a touch slide on to other keys
        audition([r]);
      });
      key.addEventListener('pointerenter', e=>{ if(e.buttons & 1) audition([r]); });
      pianoEl.appendChild(key);

      const row = document.createElement('div');
      row.className = 'row' + (isBlack(r)?' black':'') + ((r+1)%12===0?' oct-edge':'');
      row.style.top = (r*ROW_H)+'px';
      row.style.height = ROW_H+'px';
      rollEl.appendChild(row);
      rowEls.push(row);
    }
    rollEl.style.height = (ROWS*ROW_H)+'px';

    subline.textContent = `${doc.bars} bars · 1/16 grid`;
    layoutGrid();
    highlightScale();
  }

  // Zoom-only relayout: rows/keys/cells stay put, only column pixel width changes.
  function layoutGrid(){
    rollEl.style.setProperty('--cw', doc.cellW+'px');
    rollEl.classList.toggle('dense', doc.cellW<8);
    rollEl.style.width = (doc.cols*doc.cellW)+'px';
    velLaneEl.style.width = (doc.cols*doc.cellW)+'px';
    buildRuler();
    renderAll();
  }

  function buildRuler(){
    rulerEl.innerHTML='';
    rulerEl.style.width = (doc.cols*doc.cellW)+'px';
    const tickEvery = doc.cellW<8 ? 4 : 1; // beats only when zoomed out
    for(let c=0;c<=doc.cols;c+=tickEvery){
      const t = document.createElement('div');
      t.className = 'tick' + (c%STEPS_PER_BAR===0?' bar':'');
      t.style.left = (c*doc.cellW)+'px';
      rulerEl.appendChild(t);
      if(c%STEPS_PER_BAR===0 && c<doc.cols){
        const lbl = document.createElement('div');
        lbl.className='ticklabel';
        lbl.style.left=(c*doc.cellW+2)+'px';
        lbl.textContent = 'Bar '+(c/STEPS_PER_BAR+1);
        rulerEl.appendChild(lbl);
      }
    }
    const pl = document.createElement('div');
    pl.className='playline'; pl.id='ruler-playline';
    rulerEl.appendChild(pl);
    placePlayhead(playback.playing ? playback.step : playback.startStep);
  }

  function highlightScale(){
    const rootSemi = semitoneOf[document.getElementById('root').value];
    const offs = SCALES[document.getElementById('scale').value] || [];
    for(let r=0;r<ROWS;r++){
      const rel = (pitchClass(r)-rootSemi+12)%12;
      pianoEl.children[r].classList.toggle('root-hl', rel===0);
      rowEls[r].classList.toggle('scale-hl', offs.includes(rel));
    }
    scheduleAutosave();
  }
  document.getElementById('root').addEventListener('change', highlightScale);
  document.getElementById('scale').addEventListener('change', highlightScale);

  function setBars(bars){
    doc.bars = bars;
    doc.cols = bars*STEPS_PER_BAR;
    barsEl.value = String(bars);
    playback.startStep = Math.min(playback.startStep, doc.cols-1);
    // Notes fully past the new grid are dropped; notes that only partly
    // overhang it are shortened to fit instead of being left overhanging.
    doc.notes = doc.notes
      .filter(n=>n.col<doc.cols)
      .map(n=> n.len>doc.cols-n.col ? {...n, len:clampLen(n.col,n.len)} : n);
    buildKeysAndGrid();
  }
  barsEl.addEventListener('change', ()=>{
    pushHistory();
    setBars(parseInt(barsEl.value,10));
  });

  // ============================================================
  // Notes / velocity rendering
  // ============================================================
  function renderNotes(){
    noteEls.forEach(el=>el.remove());
    noteEls.clear();
    doc.notes.forEach(n=>{
      const el = document.createElement('div');
      el.className = 'note' + (n.selected?' selected':'') + (n.muted?' muted':'');
      el.style.left = (n.col*doc.cellW)+'px';
      el.style.top = (n.row*ROW_H)+'px';
      el.style.width = (n.len*doc.cellW-2)+'px';
      el.style.height = (ROW_H-2)+'px';
      el.style.background = velColor(n.vel);
      el.dataset.id = n.id;
      const rsz = document.createElement('div');
      rsz.className='rsz';
      // A fixed 8px resize strip can cover most of a short note (e.g. over
      // half of a single-cell note), making it nearly impossible to grab
      // the note to move it instead of resizing it. Scale the strip down
      // for narrow notes so most of the note stays "movable".
      const noteWidthPx = n.len*doc.cellW-2;
      rsz.style.width = Math.max(3, Math.min(8, noteWidthPx/3))+'px';
      el.appendChild(rsz);
      rollEl.appendChild(el);
      noteEls.set(n.id, el);
    });
  }

  function renderVel(){
    velLaneEl.innerHTML='';
    doc.notes.forEach(n=>{
      const bar = document.createElement('div');
      bar.className = 'vbar'+(n.selected?' selected':'');
      const w = Math.min(doc.cellW-4, 10);
      bar.style.left = (n.col*doc.cellW + (doc.cellW-w)/2)+'px';
      bar.style.width = Math.max(2,w)+'px';
      bar.style.height = Math.max(2,(n.vel/127)*VEL_LANE_H)+'px';
      bar.style.background = velColor(n.vel);
      bar.dataset.id = n.id;
      velLaneEl.appendChild(bar);
    });
  }

  // ============================================================
  // Delegated pointer interaction over the whole grid
  // ============================================================
  let drawing=null, moving=null, resizing=null, marquee=null, erasing=null;
  let gesturePushed=false;   // current gesture took an undo checkpoint

  function gridCoords(e){
    const rect = rollEl.getBoundingClientRect();
    const x = e.clientX-rect.left, y = e.clientY-rect.top;
    return { x, y, col: clampCol(Math.floor(x/doc.cellW)), row: clampRow(Math.floor(y/ROW_H)) };
  }

  rollEl.addEventListener('contextmenu', e=>e.preventDefault());

  rollEl.addEventListener('pointerdown', e=>{
    if(!e.isPrimary) return; // ignore extra fingers mid-gesture
    if(e.button===1){ startPan(e); return; }

    const {x,y,col,row} = gridCoords(e);
    const noteEl = e.target.closest('.note');

    if(e.button===2 || (e.button===0 && tool==='erase')){
      pushHistory();
      gesturePushed = true;
      erasing = {col,row};
      rollEl.setPointerCapture(e.pointerId);
      eraseAt(row,col);
      return;
    }
    if(e.button!==0) return;

    if(noteEl && tool!=='chord'){
      const id = Number(noteEl.dataset.id);
      const n = doc.notes.find(x=>x.id===id);
      if(!n) return;

      if(tool==='mute'){
        commit(()=>{ n.muted = !n.muted; });
        return;
      }
      // select and draw tools: move / resize the note under the pointer
      const isRsz = e.target.classList.contains('rsz');
      if(e.shiftKey && !isRsz){
        n.selected = !n.selected;
        renderAll();
        return;
      }
      if(!n.selected){ deselectAll(); n.selected = true; }
      pushHistory();
      gesturePushed = true;
      if(!isRsz) audition([n.row]);

      if(isRsz){
        resizing = {note:n, startLen:n.len, dragged:false};
      } else {
        let group = doc.notes.filter(g=>g.selected);
        if(e.ctrlKey || e.metaKey){
          group = group.map(g=>{
            const dup = {...g, id:doc.nextId++, selected:true};
            g.selected = false;
            doc.notes.push(dup);
            return dup;
          });
        }
        moving = {
          orig: group.map(g=>({id:g.id,row:g.row,col:g.col,len:g.len})),
          startCol:col, startRow:row, lastRow:row, shiftLock:null
        };
      }
      renderAll();
      rollEl.setPointerCapture(e.pointerId);
      return;
    }

    // empty area (or the chord tool clicking through a note)
    if(tool==='draw'){
      pushHistory();
      gesturePushed = true;
      deselectAll();
      const startCol = snapColDown(col, e.altKey);
      clearOverlap(row,startCol,1,null);
      const n = {id:doc.nextId++, row, col:startCol, len:1, vel:100, muted:false, selected:false};
      doc.notes.push(n);
      drawing = {note:n, startCol, downCol:col, dragged:false};
      audition([row]);
      renderAll();
    } else if(tool==='select'){
      if(!e.shiftKey) deselectAll();
      marquee = {x0:x,y0:y};
      marqueeEl.style.display='block';
      marqueeEl.style.left=x+'px'; marqueeEl.style.top=y+'px';
      marqueeEl.style.width='0px'; marqueeEl.style.height='0px';
      renderAll();
    } else if(tool==='chord'){
      stampChord(row,col);
    }
    rollEl.setPointerCapture(e.pointerId);
  });

  rollEl.addEventListener('pointermove', e=>{
    if(!drawing && !moving && !resizing && !marquee && !erasing) return;
    const {x,y,col,row} = gridCoords(e);

    if(erasing){
      // A fast swipe skips cells between events, so walk the line between them.
      const dc = col-erasing.col, dr = row-erasing.row, steps = Math.max(Math.abs(dc), Math.abs(dr));
      for(let i=1;i<=steps;i++) eraseAt(erasing.row+Math.round(dr*i/steps), erasing.col+Math.round(dc*i/steps));
      erasing = {col,row};
      return;
    }

    if(drawing){
      if(col===drawing.downCol && !drawing.dragged) return;
      drawing.dragged = true;
      const len = Math.max(1, col-drawing.startCol+1);
      drawing.note.len = len;
      clearOverlap(drawing.note.row, drawing.note.col, len, drawing.note.id);
      renderAll();
    }
    if(resizing){
      const len = Math.max(1, col-resizing.note.col+1);
      if(len===resizing.startLen && !resizing.dragged) return;
      resizing.dragged = true;
      resizing.note.len = len;
      renderAll();
    }
    if(moving){
      if(moving.shiftLock===null && (col!==moving.startCol || row!==moving.startRow)){
        moving.shiftLock = Math.abs(col-moving.startCol) >= Math.abs(row-moving.startRow) ? 'h' : 'v';
      }
      const lock = e.shiftKey ? moving.shiftLock : null;
      let dCol = lock==='v' ? 0 : (col-moving.startCol);
      let dRow = lock==='h' ? 0 : (row-moving.startRow);

      let minDCol=-Infinity, maxDCol=Infinity, minDRow=-Infinity, maxDRow=Infinity;
      moving.orig.forEach(o=>{
        minDCol = Math.max(minDCol, -o.col);
        maxDCol = Math.min(maxDCol, (doc.cols-o.len)-o.col);
        minDRow = Math.max(minDRow, -o.row);
        maxDRow = Math.min(maxDRow, (ROWS-1)-o.row);
      });
      dCol = Math.max(minDCol, Math.min(maxDCol, dCol));
      dRow = Math.max(minDRow, Math.min(maxDRow, dRow));

      moving.orig.forEach(o=>{
        const n = doc.notes.find(x=>x.id===o.id);
        if(n){ n.col = o.col+dCol; n.row = o.row+dRow; }
      });
      if(moving.startRow+dRow!==moving.lastRow){
        moving.lastRow = moving.startRow+dRow;
        audition([moving.lastRow]);
      }
      renderAll();
    }
    if(marquee){
      const mx=Math.min(x,marquee.x0), my=Math.min(y,marquee.y0);
      const mw=Math.abs(x-marquee.x0), mh=Math.abs(y-marquee.y0);
      marqueeEl.style.left=mx+'px'; marqueeEl.style.top=my+'px';
      marqueeEl.style.width=mw+'px'; marqueeEl.style.height=mh+'px';
      marquee.rect={mx,my,mw,mh};
    }
  });

  function finishPointer(e){
    erasing = null;

    if(drawing){
      const s = snapStepsVal();
      let len = drawing.note.len;
      // Only round to the snap grid if the user actually dragged to size the
      // note - otherwise a plain click can round 1 step up to a full snap
      // unit (e.g. Math.round(1/2)*2 === 2), silently inflating a 1-cell
      // click into a 2-cell note.
      if(s && !e.altKey && drawing.dragged) len = Math.max(s, Math.round(len/s)*s);
      drawing.note.len = clampLen(drawing.note.col, len);
      clearOverlap(drawing.note.row, drawing.note.col, drawing.note.len, drawing.note.id);
      drawing = null;
      renderAll();
    }
    if(resizing){
      const s = snapStepsVal();
      let len = resizing.note.len;
      if(s && !e.altKey && resizing.dragged) len = Math.max(s, Math.round(len/s)*s);
      resizing.note.len = clampLen(resizing.note.col, len);
      clearOverlap(resizing.note.row, resizing.note.col, resizing.note.len, resizing.note.id);
      resizing = null;
      renderAll();
    }
    if(moving){
      const s = snapStepsVal();
      const moved = moving.orig.some(o=>{ const n=doc.notes.find(x=>x.id===o.id); return n && n.col!==o.col; });
      if(s && !e.altKey && moved){
        const anchor = moving.orig[0];
        const n = doc.notes.find(x=>x.id===anchor.id);
        if(n){
          const snapped = snapCol(n.col,false);
          // Clamp the snap for the group as a whole so its spacing survives at the edges.
          const group = moving.orig.map(o=>doc.notes.find(x=>x.id===o.id)).filter(Boolean);
          const extra = Math.max(-Math.min(...group.map(g=>g.col)),
            Math.min(doc.cols-Math.max(...group.map(g=>g.col+g.len)), snapped-n.col));
          if(extra!==0){
            group.forEach(g=>{ g.col += extra; });
          }
        }
      }
      moving.orig.forEach(o=>{
        const nn = doc.notes.find(x=>x.id===o.id);
        if(nn) clearOverlap(nn.row, nn.col, nn.len, nn.id);
      });
      moving = null;
      renderAll();
    }
    if(marquee){
      if(marquee.rect){
        const {mx,my,mw,mh} = marquee.rect;
        doc.notes.forEach(n=>{
          const nx=n.col*doc.cellW, ny=n.row*ROW_H, nw=n.len*doc.cellW, nh=ROW_H;
          if(nx<mx+mw && nx+nw>mx && ny<my+mh && ny+nh>my) n.selected=true;
        });
        renderAll();
      }
      marqueeEl.style.display='none';
      marquee = null;
    }
    if(gesturePushed){ gesturePushed = false; dropNoopHistory(); }
    stopPan();
  }
  rollEl.addEventListener('pointerup', finishPointer);
  rollEl.addEventListener('pointercancel', finishPointer);

  // The undo checkpoint for a whole erase-drag gesture is pushed once, at
  // pointerdown, not per cell - so this just mutates and re-renders.
  function eraseAt(row,col){
    doc.notes = doc.notes.filter(n=>!(n.row===row && col>=n.col && col<n.col+n.len));
    renderAll();
  }

  // ============================================================
  // Velocity lane: click/drag paints velocity for whatever note starts under the cursor
  // ============================================================
  velLaneEl.addEventListener('pointerdown', e=>{
    e.stopPropagation();
    pushHistory();
    velLaneEl.setPointerCapture(e.pointerId);
    applyVel(e);
  });
  velLaneEl.addEventListener('pointermove', e=>{
    if(e.buttons & 1) applyVel(e);
  });
  function applyVel(e){
    const rect = velLaneEl.getBoundingClientRect();
    const x = e.clientX-rect.left, y = e.clientY-rect.top;
    const col = clampCol(Math.floor(x/doc.cellW));
    const v = Math.round((1 - Math.max(0,Math.min(1,y/VEL_LANE_H)))*127);
    const here = doc.notes.filter(n=>n.col===col);
    const picked = here.filter(n=>n.selected);
    (picked.length ? picked : here).forEach(n=>{ n.vel = Math.max(1,Math.min(127,v)); });
    renderAll();
  }

  // ============================================================
  // Chord stamping
  // ============================================================
  function stampChord(rootRow,col){
    const type = document.getElementById('chordtype').value;
    const offs = CHORDS[type];
    const startCol = snapColDown(col,false);
    const len = clampLen(startCol, 4);
    const inRange = offs.filter(off => rootRow-off>=0 && rootRow-off<ROWS);
    if(!inRange.length) return;
    audition(inRange.map(off=>rootRow-off));
    commit(()=>{
      inRange.forEach(off=>{
        const r = rootRow - off;
        clearOverlap(r,startCol,len,null);
        doc.notes.push({id:doc.nextId++, row:r, col:startCol, len, vel:100, muted:false, selected:false});
      });
    });
    if(inRange.length<offs.length) setStatus('Part of that chord is above B5 and was left out.');
  }

  // ============================================================
  // Middle-mouse pan
  // ============================================================
  let panState = null;
  function startPan(e){
    e.preventDefault();
    panState = {x:e.clientX, scrollLeft:mainContainerEl.scrollLeft};
    window.addEventListener('pointermove', onPan);
  }
  function onPan(e){
    if(!panState) return;
    mainContainerEl.scrollLeft = panState.scrollLeft - (e.clientX-panState.x);
  }
  function stopPan(){
    panState = null;
    window.removeEventListener('pointermove', onPan);
  }

  // ============================================================
  // Zoom (wheel, anchored left; only column width changes) and slider
  // ============================================================
  const zoomInput = document.getElementById('zoom');
  const zoomValEl = document.getElementById('zoomVal');

  function setZoom(v){
    v = Math.max(parseInt(zoomInput.min,10), Math.min(parseInt(zoomInput.max,10), Math.round(v)));
    zoomInput.value = v;
    zoomValEl.textContent = v+'px';
    const left = mainContainerEl.scrollLeft/doc.cellW;
    doc.cellW = v;
    layoutGrid();
    mainContainerEl.scrollLeft = left*v;
  }

  // Width available for the actual column grid inside the scrolling
  // container: its padding box minus the fixed-width piano-key column.
  function gridViewportWidth(){
    const cs = getComputedStyle(mainContainerEl);
    const pad = parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight);
    return Math.max(1, mainContainerEl.clientWidth - pad - 52);
  }

  function zoomToFit(){
    setZoom(Math.floor(gridViewportWidth()/doc.cols));
    mainContainerEl.scrollLeft = 0;
  }

  function zoomToSelection(){
    const sel = doc.notes.filter(n=>n.selected);
    if(!sel.length){ zoomToFit(); return; }
    const minCol = Math.min(...sel.map(n=>n.col));
    const maxCol = Math.max(...sel.map(n=>n.col+n.len));
    setZoom(gridViewportWidth()/Math.max(1, maxCol-minCol));
    mainContainerEl.scrollLeft = Math.max(0, minCol*doc.cellW);
  }

  rollContainerEl.addEventListener('wheel', e=>{
    if(!e.ctrlKey && !e.altKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(parseInt(zoomInput.value,10) + (e.deltaY<0 ? 2 : -2));
  }, {passive:false});

  zoomInput.addEventListener('input', e=>{
    setZoom(parseInt(e.target.value,10));
  });
  document.getElementById('zoomFit').addEventListener('click', zoomToFit);
  document.getElementById('zoomSel').addEventListener('click', zoomToSelection);

  // ============================================================
  // Tool switching
  // ============================================================
  document.querySelectorAll('[data-tool]').forEach(btn=>{
    btn.addEventListener('click', ()=> setTool(btn.dataset.tool));
  });
  function setTool(t){
    tool = t;
    document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active', b.dataset.tool===t));
  }

  // ============================================================
  // Top-level actions
  // ============================================================
  document.getElementById('undo').addEventListener('click', undo);
  document.getElementById('redo').addEventListener('click', redo);

  document.getElementById('clear').addEventListener('click', ()=>{
    commit(()=>{ doc.notes = []; });
  });

  document.getElementById('quantize').addEventListener('click', quantizeSelection);

  // Quantizing several notes at once used to remove notes from each other
  // whenever two of them landed on the same cell after snapping, because
  // each note's overlap-clear only protected itself. Now the whole batch is
  // protected from each other and any resulting duplicates are collapsed
  // deterministically (first note in the batch wins) instead of depending
  // on iteration order.
  function quantizeSelection(){
    commit(()=>{
      const target = doc.notes.some(n=>n.selected) ? doc.notes.filter(n=>n.selected) : doc.notes;
      const ids = new Set(target.map(n=>n.id));
      target.forEach(n=>{ n.col = snapCol(n.col,false); });
      doc.notes = doc.notes.filter(n => ids.has(n.id) || !target.some(t=>t.row===n.row && overlaps(t,n)));
      collapseBatchOverlaps(target);
    });
  }
  function collapseBatchOverlaps(batch){
    const kept = [];
    batch.forEach(n=>{
      if(!doc.notes.includes(n)) return;
      const clash = kept.find(k=>k.row===n.row && overlaps(k,n));
      if(clash) doc.notes = doc.notes.filter(x=>x!==n);
      else kept.push(n);
    });
  }

  document.getElementById('humanize').addEventListener('click', ()=>{
    commit(()=>{
      const target = doc.notes.some(n=>n.selected) ? doc.notes.filter(n=>n.selected) : doc.notes;
      target.forEach(n=>{
        const jitter = Math.round((Math.random()-0.5)*30);
        n.vel = Math.max(1,Math.min(127, n.vel+jitter));
      });
    });
  });

  // ============================================================
  // Clipboard (copy / paste / duplicate)
  // ============================================================
  function copySelection(){
    clipboard = clone(doc.notes.filter(n=>n.selected));
  }
  // Lands a block immediately to its own right, growing the grid if needed.
  // Returns the new notes, or null when there is no room: squeezing them in
  // would overwrite the originals.
  function placeAfter(block){
    const minCol = Math.min(...block.map(n=>n.col));
    const maxEnd = Math.max(...block.map(n=>n.col+n.len));
    const shift = maxEnd-minCol;
    const bars = BAR_CHOICES.find(b=>b>=doc.bars && b*STEPS_PER_BAR>=maxEnd+shift);
    if(!bars){ setStatus('No room: the grid is at its 16-bar maximum.'); return null; }
    let placed;
    commit(()=>{
      if(bars!==doc.bars) setBars(bars);
      deselectAll();
      placed = block.map(n=>({...n, id:doc.nextId++, col:n.col+shift, selected:true}));
      placed.forEach(n=>clearOverlap(n.row, n.col, n.len, null));
      doc.notes.push(...placed);
    });
    return placed;
  }
  function pasteClipboard(){
    if(!clipboard.length) return;
    const placed = placeAfter(clipboard);
    if(placed) clipboard = clone(placed); // pasting again continues to the right
  }
  function duplicateSelection(){
    const sel = doc.notes.filter(n=>n.selected);
    if(sel.length) placeAfter(sel);
  }
  function nudgeSelection(dRow, dCol){
    const sel = doc.notes.filter(n=>n.selected);
    if(!sel.length) return;
    if(sel.some(n=>n.row+dRow<0 || n.row+dRow>=ROWS || n.col+dCol<0 || n.col+n.len+dCol>doc.cols)) return;
    commit(()=>{
      sel.forEach(n=>{ n.row += dRow; n.col += dCol; });
      doc.notes = doc.notes.filter(n=>n.selected || !sel.some(s=>s.row===n.row && overlaps(s,n)));
    });
    if(dRow) audition([...new Set(sel.map(n=>n.row))]);
  }

  // ============================================================
  // Keyboard shortcuts
  // ============================================================
  // After a mouse/touch click on a control, hand the keyboard back to the
  // grid. Keyboard users keep their focus.
  const controlsEl = document.getElementById('controls');
  let controlByPointer = false;
  controlsEl.addEventListener('pointerdown', ()=>{ controlByPointer = true; });
  controlsEl.addEventListener('keydown', ()=>{ controlByPointer = false; });
  controlsEl.addEventListener('change', e=>{ if(controlByPointer) e.target.blur(); });
  controlsEl.addEventListener('click', e=>{
    if(controlByPointer && e.target.tagName==='BUTTON') e.target.blur();
  });

  const TOOL_KEYS = {b:'draw', s:'select', c:'chord', m:'mute', e:'erase'};
  const ARROWS = {ArrowUp:[-1,0], ArrowDown:[1,0], ArrowLeft:[0,-1], ArrowRight:[0,1]};

  window.addEventListener('keydown', e=>{
    const tag = document.activeElement.tagName;
    if(tag==='INPUT' || tag==='SELECT') return;
    if(e.code==='Space'){
      if(tag==='BUTTON') return; // Space activates a focused button
      e.preventDefault();
      playback.playing ? doStop() : doPlay();
      return;
    }
    if(e.key==='Delete' || e.key==='Backspace'){
      if(doc.notes.some(n=>n.selected)){
        commit(()=>{ doc.notes = doc.notes.filter(n=>!n.selected); });
      }
      return;
    }
    const k = e.key.toLowerCase();
    if(!e.ctrlKey && !e.metaKey){
      if(e.altKey) return;
      if(ARROWS[e.key] && doc.notes.some(n=>n.selected)){
        e.preventDefault();
        const [dr,dc] = ARROWS[e.key];
        nudgeSelection(dr*(e.shiftKey?12:1), dc*(snapStepsVal()||1));
      }
      else if(e.key==='Escape'){ deselectAll(); renderAll(); }
      else if(TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
      return;
    }
    const action = {
      z: e.shiftKey ? redo : undo, y: redo, q: quantizeSelection,
      c: copySelection, v: pasteClipboard, d: duplicateSelection,
      a: ()=>{ doc.notes.forEach(n=>n.selected=true); renderAll(); },
    }[k];
    if(action && (k==='z' || !e.shiftKey)){ e.preventDefault(); action(); }
  });

  // ============================================================
  // Instruments
  // ============================================================
  // Tone.PolySynth requires its voice class to extend Tone.Monophonic, and
  // Tone.PluckSynth doesn't (it's a physical-model instrument with no
  // standard oscillator/envelope voice interface) - wrapping it in
  // PolySynth throws "Voice must extend Monophonic class" as soon as
  // anything tries to play. Fake polyphony instead with a small round-robin
  // pool of plain PluckSynth instances, exposing the same
  // triggerAttackRelease interface the rest of the app expects.
  function buildPluckPool(size){
    const voices = Array.from({length:size}, ()=> new Tone.PluckSynth().connect(master));
    let next = 0;
    return {
      triggerAttackRelease(note, duration, time, velocity){
        voices[next].triggerAttackRelease(note, duration, time, velocity);
        next = (next+1)%voices.length;
      },
    };
  }

  // Salamander Grand Piano, sampled every minor third across our range, so no
  // note is pitch-shifted by more than a semitone.
  const PIANO_SAMPLES = ['C3','D#3','F#3','A3','C4','D#4','F#4','A4','C5','D#5','F#5','A5','C6'];
  const master = new Tone.Limiter(-2).toDestination(); // chords would clip otherwise

  const instruments = {}; // kind -> Promise of a ready-to-play instrument
  function getInstrument(kind){
    if(!instruments[kind]){
      instruments[kind] = buildInstrument(kind);
      instruments[kind].catch(()=>{ delete instruments[kind]; }); // allow a retry
    }
    return instruments[kind];
  }
  async function buildInstrument(kind){
    if(kind==='pluck') return buildPluckPool(16);
    if(kind==='synth'){
      const synth = new Tone.PolySynth().connect(master);
      synth.volume.value = -10;
      return synth;
    }
    const LOADING = 'Loading piano…';
    setStatus(LOADING);
    return new Promise((resolve,reject)=>{
      const sampler = new Tone.Sampler({
        urls: Object.fromEntries(PIANO_SAMPLES.map(n=>[n, n.replace('#','s')+'.mp3'])),
        baseUrl: 'https://tonejs.github.io/audio/salamander/',
        release: 0.8,
        onload: ()=>{
          if(statusEl.textContent===LOADING) setStatus('');
          resolve(sampler);
        },
        onerror: reject,
      }).connect(master);
    });
  }
  // The selected instrument, or the synth if the piano samples can't be fetched.
  async function currentInstrument(){
    try{ return await getInstrument(instrumentEl.value); }
    catch(err){
      setStatus('Could not load the piano samples, using the synth instead.');
      return getInstrument('synth');
    }
  }
  instrumentEl.addEventListener('change', async ()=>{
    scheduleAutosave();
    const run = playback.run;
    const inst = await currentInstrument();
    if(playback.playing && run===playback.run) playback.instrument = inst;
  });

  // Short preview of some rows; silent during playback so it doesn't muddy the mix.
  async function audition(rows){
    if(playback.playing) return;
    await Tone.start();
    const inst = await currentInstrument();
    if(playback.playing) return;
    rows.forEach(r=>inst.triggerAttackRelease(notes[r], 0.3, Tone.now(), 0.8));
  }

  // ============================================================
  // Playback
  // ============================================================
  async function doPlay(){
    doStop();
    const run = ++playback.run;
    playback.playing = true;
    playback.step = playback.startStep;
    await Tone.start();
    const inst = await currentInstrument();
    if(run!==playback.run) return; // stopped or restarted while loading
    playback.instrument = inst;
    Tone.Transport.bpm.value = getBpm();

    playback.scheduledEvent = Tone.Transport.scheduleRepeat(time=>{
      if(playback.step>=doc.cols){
        if(document.getElementById('loop').checked) playback.step = 0;
        else {
          Tone.Draw.schedule(()=>{ if(run===playback.run) doStop(); }, time);
          return;
        }
      }
      const step = playback.step++;
      const stepSeconds = Tone.Time(STEP).toSeconds(); // read live so tempo changes apply
      doc.notes.forEach(n=>{
        if(n.col===step && !n.muted){
          playback.instrument.triggerAttackRelease(notes[n.row], n.len*stepSeconds, time, n.vel/127);
        }
      });
      // Tone schedules audio slightly ahead; Draw lines the visuals up with it.
      Tone.Draw.schedule(()=>{ if(run===playback.run) showStep(step); }, time);
    }, STEP);

    Tone.Transport.start();
  }

  function doStop(){
    playback.playing = false;
    playback.run++;
    Tone.Transport.stop();
    Tone.Transport.cancel();
    if(playback.instrument && playback.instrument.releaseAll) playback.instrument.releaseAll();
    clearPlayheadVisual();
    placePlayhead(playback.startStep);
  }

  function placePlayhead(step){
    const x = (step*doc.cellW)+'px';
    playheadEl.style.left = x;
    document.getElementById('ruler-playline').style.left = x;
  }
  function showStep(step){
    clearPlayheadVisual();
    placePlayhead(step);
    doc.notes.forEach(n=>{
      if(n.muted || step<n.col || step>=n.col+n.len) return;
      noteEls.get(n.id).classList.add('playing');
      pianoEl.children[n.row].classList.add('playing');
    });
    // Page the view along once the playhead leaves it.
    const x = step*doc.cellW, left = mainContainerEl.scrollLeft;
    if(x<left || x>=left+gridViewportWidth()) mainContainerEl.scrollLeft = x;
  }
  function clearPlayheadVisual(){
    document.querySelectorAll('.playing').forEach(el=>el.classList.remove('playing'));
  }

  // Click the ruler to choose where playback starts.
  rulerEl.addEventListener('click', e=>{
    const x = e.clientX-rulerEl.getBoundingClientRect().left;
    playback.startStep = snapColDown(clampCol(Math.floor(x/doc.cellW)), e.altKey);
    if(playback.playing) playback.step = playback.startStep;
    else placePlayhead(playback.startStep);
  });

  document.getElementById('play').addEventListener('click', doPlay);
  document.getElementById('stop').addEventListener('click', doStop);
  bpmEl.addEventListener('change', ()=>{
    bpmEl.value = getBpm();
    Tone.Transport.bpm.value = getBpm();
    scheduleAutosave();
  });

  // ============================================================
  // Save / load
  // ============================================================
  function serialize(){
    return JSON.stringify({
      bars:doc.bars, notes:doc.notes, bpm:getBpm(), instrument:instrumentEl.value,
      root:document.getElementById('root').value, scale:document.getElementById('scale').value,
    });
  }
  function applySaved(raw){
    const data = JSON.parse(raw);
    const bars = BAR_CHOICES.includes(data.bars) ? data.bars : doc.bars;
    const cols = bars*STEPS_PER_BAR;
    const whole = (v,lo,hi)=>Number.isInteger(v) && v>=lo && v<=hi;
    const saved = (data.notes || data) // tolerate old save format
      .filter(n=>whole(n.row,0,ROWS-1) && whole(n.col,0,cols-1) && whole(n.len,1,cols) && whole(n.vel,1,127));
    doc.notes = saved.map((n,i)=>({id:i+1, row:n.row, col:n.col, len:n.len, vel:n.vel, muted:!!n.muted, selected:false}));
    doc.nextId = saved.length+1;
    if(data.bpm) bpmEl.value = data.bpm;
    [['instrument',data.instrument],['root',data.root],['scale',data.scale]].forEach(([id,v])=>{
      const el = document.getElementById(id);
      if([...el.options].some(o=>o.value===v)) el.value = v;
    });
    bpmEl.value = getBpm();
    Tone.Transport.bpm.value = getBpm();
    setBars(bars);
  }

  // The working pattern survives a reload. Kept apart from the Save slot so
  // experimenting never overwrites a deliberate save.
  let autosaveTimer = null, autosaveReady = false;
  function scheduleAutosave(){
    if(!autosaveReady) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(autosaveNow, 400);
  }
  function autosaveNow(){
    try{ localStorage.setItem(AUTOSAVE_KEY, serialize()); } catch(err){ /* storage blocked or full */ }
  }
  window.addEventListener('pagehide', ()=>{ if(autosaveReady) autosaveNow(); });

  document.getElementById('save').addEventListener('click', ()=>{
    try{ localStorage.setItem(SAVE_KEY, serialize()); setStatus('Pattern saved in this browser.'); }
    catch(err){ setStatus('Could not save: browser storage is unavailable.'); }
  });
  document.getElementById('load').addEventListener('click', ()=>{
    try{
      const raw = localStorage.getItem(SAVE_KEY);
      if(!raw){ setStatus('No saved pattern found.'); return; }
      pushHistory();
      applySaved(raw);
      setStatus('Pattern loaded.');
    } catch(err){ setStatus('Could not load the saved pattern.'); }
  });

  // ============================================================
  // MIDI export
  // ============================================================
  // MidiWriter tracks are sequential (each event's "wait" is measured from
  // the end of the previous event on that track), so a single track can't
  // represent two notes that overlap in time. The previous implementation
  // grouped notes by identical start column into chords but still used one
  // running cursor, so any note that started while an earlier, longer note
  // was still sounding got its wait time clamped to 0 and was pushed to
  // start right after that earlier note instead of at its real position.
  //
  // Fix: greedily assign each note to the first "voice" (track) that is
  // free at its start time - i.e. do interval scheduling - so every voice
  // is internally non-overlapping and can safely use the sequential
  // wait/duration model. Notes that must sound simultaneously (chords)
  // simply end up in different voices, each keeping its own velocity.
  function assignVoices(activeNotes){
    const sorted = activeNotes.slice().sort((a,b)=>a.col-b.col);
    const voiceEndTicks = [];
    const voices = [];
    sorted.forEach(n=>{
      const startTicks = n.col*TICKS_PER_16TH;
      const durTicks = n.len*TICKS_PER_16TH;
      let vi = voiceEndTicks.findIndex(end=>end<=startTicks);
      if(vi===-1){ vi = voices.length; voices.push([]); voiceEndTicks.push(0); }
      voices[vi].push({startTicks, durTicks, pitch:notes[n.row], vel:n.vel});
      voiceEndTicks[vi] = startTicks+durTicks;
    });
    return voices;
  }

  // General MIDI program numbers (0-indexed - MidiWriter's ProgramChangeEvent
  // writes the `instrument` value as the raw program-change data byte, not
  // the 1-indexed number GM patch lists are usually printed with) chosen to
  // roughly match each in-app instrument, so a file opened in another DAW or
  // played on real GM hardware sounds close to what was heard here.
  const GM_PROGRAM = { synth: 80, piano: 0, pluck: 45 }; // Lead 1 (square), Acoustic Grand Piano, Pizzicato Strings

  document.getElementById('export').addEventListener('click', ()=>{
    const active = doc.notes.filter(n=>!n.muted);
    if(!active.length){ setStatus('Nothing to export.'); return; }

    const bpm = getBpm();
    const program = GM_PROGRAM[document.getElementById('instrument').value] ?? 0;

    const tracks = assignVoices(active).map((events, i)=>{
      const track = new MidiWriter.Track();
      if(i===0) track.setTempo(bpm); // conductor track: tempo applies to the whole file
      track.addEvent(new MidiWriter.ProgramChangeEvent({instrument:program}));
      let cursorTicks = 0;
      events.forEach(ev=>{
        const waitTicks = Math.max(0, ev.startTicks-cursorTicks);
        track.addEvent(new MidiWriter.NoteEvent({
          pitch: [ev.pitch],
          duration: 'T'+ev.durTicks,
          // NoteEvent defaults `wait` to 0 via Object.assign, but that
          // default only applies if the key is absent - explicitly passing
          // `wait: undefined` (e.g. via a `cond ? val : undefined` ternary)
          // overwrites it and crashes deep inside Utils.getTickDuration.
          // Always pass an explicit tick string instead, 'T0' included.
          wait: 'T'+waitTicks,
          velocity: Math.max(1, Math.round(ev.vel/127*100))
        }));
        cursorTicks = ev.startTicks+ev.durTicks;
      });
      return track;
    });

    const writer = new MidiWriter.Writer(tracks);
    const blob = new Blob([writer.buildFile()], {type:'audio/midi'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'pattern.mid'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
  });

  // ============================================================
  // MIDI import
  // ============================================================
  const NOTE_NAMES_ASC = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  // Standard MIDI note numbers to our row index (our grid only covers C3-B5).
  function midiNumberToRow(num){
    const name = NOTE_NAMES_ASC[((num%12)+12)%12] + (Math.floor(num/12)-1);
    const idx = notes.indexOf(name);
    return idx===-1 ? null : idx;
  }

  async function importMidiFile(file){
    const midi = new Midi(await file.arrayBuffer());
    const ppq = midi.header.ppq;
    const STEPS_PER_QUARTER = 4; // our grid column is a 16th note

    const imported = [];
    let skippedOutOfRange = 0;
    midi.tracks.forEach(track=>{
      track.notes.forEach(note=>{
        const row = midiNumberToRow(note.midi);
        if(row===null){ skippedOutOfRange++; return; }
        imported.push({
          row,
          col: Math.round(note.ticks/ppq*STEPS_PER_QUARTER),
          len: Math.max(1, Math.round(note.durationTicks/ppq*STEPS_PER_QUARTER)),
          vel: Math.max(1, Math.min(127, Math.round(note.velocity*127))),
        });
      });
    });
    if(!imported.length){
      setStatus('No compatible notes found in that MIDI file (only pitches C3-B5 are supported).');
      return;
    }

    // Grow the grid to fit, capped at the largest bar count the UI offers.
    const maxEndCol = Math.max(...imported.map(n=>n.col+n.len));
    const bars = BAR_CHOICES.find(b => b*STEPS_PER_BAR>=maxEndCol) || 16;

    pushHistory();
    doc.notes = [];
    setBars(bars);
    let droppedBeyondGrid = 0;
    imported
      .sort((a,b)=>a.col-b.col)
      .forEach(n=>{
        if(n.col>=doc.cols){ droppedBeyondGrid++; return; }
        const len = clampLen(n.col, n.len);
        clearOverlap(n.row, n.col, len, null);
        doc.notes.push({id:doc.nextId++, row:n.row, col:n.col, len, vel:n.vel, muted:false, selected:false});
      });

    const tempo = midi.header.tempos[0];
    if(tempo){
      bpmEl.value = Math.round(tempo.bpm);
      bpmEl.value = getBpm();
      Tone.Transport.bpm.value = getBpm();
    }
    renderAll();

    let msg = `Imported ${doc.notes.length} note${doc.notes.length===1?'':'s'}.`;
    if(skippedOutOfRange) msg += ` ${skippedOutOfRange} note(s) outside the C3-B5 range were skipped.`;
    if(droppedBeyondGrid) msg += ` ${droppedBeyondGrid} note(s) beyond the ${bars}-bar grid were dropped.`;
    setStatus(msg);
  }

  document.getElementById('importMidi').addEventListener('click', ()=>{
    document.getElementById('importMidiFile').click();
  });
  document.getElementById('importMidiFile').addEventListener('change', async e=>{
    const file = e.target.files[0];
    e.target.value = ''; // allow re-importing the same file again later
    if(!file) return;
    try{ await importMidiFile(file); }
    catch(err){ setStatus('Could not read that MIDI file: '+err.message); }
  });

  // ============================================================
  // Init
  // ============================================================
  // Browsers can restore stale control values on reload, so push ours out.
  zoomInput.value = doc.cellW;
  zoomValEl.textContent = doc.cellW+'px';
  setBars(doc.bars);
  try{
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if(raw) applySaved(raw);
  } catch(err){ /* storage blocked or corrupt: start empty */ }
  autosaveReady = true;
  // Fetch samples on first interaction, not on page load: this page is embedded in a post.
  window.addEventListener('pointerdown', currentInstrument, {once:true});
})();
