(() => {
  // ---------- Utilities ----------
  const pad = n => String(n).padStart(2,'0');
  const mmss = s => `${pad(Math.floor(s/60))}:${pad(Math.floor(s%60))}`;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));

  const LS_PROGRAMS = 'hiit.programs.v1';
  const LS_SELECTED = 'hiit.selectedProgramId.v1';

  // ---------- State ----------
  let title = 'My HIIT';
  let rounds = 3;
  let blocks = [
    { id: uid(), name: 'Exercise', seconds: 60, type: 'work' },
    { id: uid(), name: 'Rest', seconds: 10, type: 'rest' },
  ];

  let isRunning = false;
  let activeIndex = 0;
  let activeRound = 1;
  let remaining = blocks[0].seconds;
  let lastTs = 0;
  let rafId = 0;

  // Audio
  let audioCtx = null;
  function ping(kind='transition'){
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext||window.webkitAudioContext)();
    } catch { return; }
    const ctx = audioCtx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const now = ctx.currentTime;
    const duration = kind==='start'?0.25:(kind==='rest'?0.18:0.2);
    const freq = kind==='start'?520:(kind==='rest'?440:480);
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.06, now+0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now+duration);
    o.connect(g); g.connect(ctx.destination);
    o.start(now); o.stop(now+duration+0.02);
  }

  // ---------- DOM ----------
  const els = {
    tabTrain: document.getElementById('tab-train'),
    tabPrograms: document.getElementById('tab-programs'),
    viewTrain: document.getElementById('view-train'),
    viewPrograms: document.getElementById('view-programs'),
    title: document.getElementById('title'),
    rounds: document.getElementById('rounds'),
    addWork: document.getElementById('add-work'),
    addRest: document.getElementById('add-rest'),
    blocks: document.getElementById('blocks'),
    saveAs: document.getElementById('save-as'),
    overwrite: document.getElementById('overwrite'),
    reset: document.getElementById('reset'),
    start: document.getElementById('start'),
    skip: document.getElementById('skip'),
    pause: document.getElementById('pause'),
    roundCur: document.getElementById('roundCur'),
    roundTot: document.getElementById('roundTot'),
    activeName: document.getElementById('activeName'),
    ring: document.getElementById('ring'),
    timeLabel: document.getElementById('timeLabel'),
    totalTime: document.getElementById('totalTime'),
    elapsed: document.getElementById('elapsed'),
    programList: document.getElementById('programList'),
  };

  // Tabs
  els.tabTrain.onclick = () => {
    els.tabTrain.classList.add('active'); els.tabPrograms.classList.remove('active');
    els.viewTrain.style.display='grid'; els.viewPrograms.style.display='none';
  };
  els.tabPrograms.onclick = () => {
    els.tabPrograms.classList.add('active'); els.tabTrain.classList.remove('active');
    els.viewPrograms.style.display='block'; els.viewTrain.style.display='none';
    renderProgramList();
  };

  // Inputs
  els.title.oninput = e => { title = e.target.value; };
  els.rounds.oninput = e => { rounds = Math.max(1, Math.min(99, Number(e.target.value)||1)); els.rounds.value = rounds; els.roundTot.textContent = rounds; renderTotals(); };
  els.addWork.onclick = () => { blocks.push({ id: uid(), name:'Exercise', seconds:60, type:'work' }); renderBlocks(); };
  els.addRest.onclick = () => { blocks.push({ id: uid(), name:'Rest', seconds:10, type:'rest' }); renderBlocks(); };
  els.saveAs.onclick = () => {
    const name = prompt('Save as:', title) || title;
    const id = uid();
    const programs = loadPrograms();
    const prog = { id, name, rounds, blocks };
    programs.unshift(prog);
    savePrograms(programs);
    localStorage.setItem(LS_SELECTED, id);
    alert('Saved');
  };
  els.overwrite.onclick = () => {
    const sel = localStorage.getItem(LS_SELECTED);
    if (!sel) return els.saveAs.click();
    const programs = loadPrograms().map(p => p.id===sel ? { ...p, name:title, rounds, blocks } : p);
    savePrograms(programs); alert('Overwritten');
  };
  els.reset.onclick = () => { resetAll(); };

  // Timer buttons
  els.start.onclick = () => { if (!isRunning){ isRunning = true; ping('start'); lastTs = performance.now(); loop(); } };
  els.pause.onclick = () => { isRunning = false; cancelAnimationFrame(rafId); };
  els.skip.onclick  = () => { advance(); };

  // ---------- Render Blocks ----------
  function renderBlocks(){
    els.blocks.innerHTML = '';
    blocks.forEach((b, i) => {
      const row = document.createElement('div');
      row.className = 'card';
      row.style.display='grid';
      row.style.gridTemplateColumns='80px 1fr 100px 120px';
      row.style.gap='8px';
      row.style.alignItems='center';

      // type
      const type = document.createElement('select');
      type.className='type';
      type.innerHTML = `<option value="work">Exercise</option><option value="rest">Rest</option>`;
      type.value = b.type;
      type.onchange = e => { b.type = e.target.value; renderTotals(); };

      // name
      const name = document.createElement('input');
      name.value = b.name;
      name.oninput = e => { b.name = e.target.value; };

      // seconds
      const secWrap = document.createElement('div');
      secWrap.className='inline';
      const sec = document.createElement('input');
      sec.type='number'; sec.min='1'; sec.max='3600'; sec.value = b.seconds;
      sec.oninput = e => { b.seconds = Math.max(1, Math.min(3600, Number(e.target.value)||60)); renderTotals(); if (i===activeIndex) remaining = Math.min(remaining, b.seconds); };
      const secLbl = document.createElement('div'); secLbl.textContent='sec'; secLbl.className='muted';
      secWrap.appendChild(sec); secWrap.appendChild(secLbl);

      // controls
      const ctrls = document.createElement('div');
      ctrls.className='inline';
      const up = document.createElement('button'); up.textContent='↑'; up.className='secondary'; up.onclick=()=>{ if(i>0){ [blocks[i-1], blocks[i]]=[blocks[i], blocks[i-1]]; renderBlocks(); } };
      const dn = document.createElement('button'); dn.textContent='↓'; dn.className='secondary'; dn.onclick=()=>{ if(i<blocks.length-1){ [blocks[i+1], blocks[i]]=[blocks[i], blocks[i+1]]; renderBlocks(); } };
      const del = document.createElement('button'); del.textContent='✕'; del.className='secondary'; del.onclick=()=>{ blocks.splice(i,1); renderBlocks(); renderTotals(); };
      ctrls.append(up,dn,del);

      row.append(type,name,secWrap,ctrls);
      els.blocks.appendChild(row);
    });
    renderTotals();
  }

  // ---------- Ring ----------
  const size = 240, stroke=14, r=(size-stroke)/2, c=2*Math.PI*r;
  const svg = els.ring;
  function mk(tag, attrs){ const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; }
  const bg = mk('circle', { cx:size/2, cy:size/2, r, stroke:'#ffffff25', 'stroke-width':stroke, fill:'none' });
  const fg = mk('circle', { cx:size/2, cy:size/2, r, stroke:'currentColor', 'stroke-width':stroke, 'stroke-linecap':'round', fill:'none', 'stroke-dasharray':c, 'stroke-dashoffset':0 });
  svg.appendChild(bg); svg.appendChild(fg);

  function setRingFraction(frac){
    frac = Math.min(1, Math.max(0, frac));
    const offset = c * (1 - frac);
    fg.setAttribute('stroke-dashoffset', String(offset));
  }

  // ---------- Timer Logic ----------
  function loop(ts){
    if (!isRunning) return;
    rafId = requestAnimationFrame(loop);
    ts = ts || performance.now();
    const dt = Math.max(0, Math.min(1, (ts - lastTs)/1000));
    lastTs = ts;
    remaining -= dt;
    if (remaining > 0.01) {
      updateUI();
      return;
    }
    // advance
    advance();
  }

  function advance(){
    const nextIndex = (activeIndex + 1) % blocks.length;
    const nextRound = nextIndex===0 ? activeRound+1 : activeRound;
    if (nextIndex===0 && nextRound > rounds){
      // finished
      isRunning = false; updateUI(); return;
    }
    const nextBlock = blocks[nextIndex];
    if (nextBlock.type === 'rest') ping('rest');
    else if (nextBlock.type === 'work' && nextIndex===0) ping('start');
    else ping('transition');
    activeIndex = nextIndex;
    activeRound = nextRound;
    remaining = nextBlock.seconds;
    updateUI();
  }

  function resetAll(){
    isRunning = false;
    activeIndex = 0;
    activeRound = 1;
    remaining = blocks[0] ? blocks[0].seconds : 60;
    updateUI();
  }

  function perRoundSeconds(){ return blocks.reduce((s,b)=>s+(b.seconds||0),0); }
  function totalSeconds(){ return rounds * perRoundSeconds(); }
  function elapsedSeconds(){
    const prevRounds = (activeRound-1)*perRoundSeconds();
    const prevBlocks = blocks.slice(0, activeIndex).reduce((s,b)=>s+b.seconds,0);
    const cur = (blocks[activeIndex]?.seconds||0) - remaining;
    return Math.max(0, Math.floor(prevRounds + prevBlocks + cur));
  }

  function updateUI(){
    // labels
    els.roundCur.textContent = activeRound;
    els.roundTot.textContent = rounds;
    const active = blocks[activeIndex];
    els.activeName.textContent = active ? (active.type==='work' ? (active.name||'Exercise') : 'Rest') : 'Done';
    els.timeLabel.textContent = mmss(Math.ceil(remaining));
    // ring
    const activeSec = active ? active.seconds : 1;
    setRingFraction(remaining / activeSec);
    // totals
    els.totalTime.textContent = mmss(totalSeconds());
    els.elapsed.textContent = mmss(elapsedSeconds());
  }

  function renderTotals(){
    els.totalTime.textContent = mmss(totalSeconds());
  }

  // ---------- Programs Storage ----------
  function loadPrograms(){
    try { return JSON.parse(localStorage.getItem(LS_PROGRAMS)) || []; } catch { return []; }
  }
  function savePrograms(list){
    localStorage.setItem(LS_PROGRAMS, JSON.stringify(list));
  }

  function renderProgramList(){
    const list = loadPrograms();
    els.programList.innerHTML = '';
    if (!list.length){
      const empty = document.createElement('div'); empty.className='muted'; empty.textContent='No programs saved yet.';
      els.programList.appendChild(empty); return;
    }
    list.forEach(p => {
      const card = document.createElement('div'); card.className='card';
      const top = document.createElement('div'); top.style.display='flex'; top.style.justifyContent='space-between'; top.style.alignItems='center';
      const left = document.createElement('div');
      const name = document.createElement('div'); name.style.fontWeight='600'; name.textContent = p.name;
      const meta = document.createElement('div'); meta.className='tag'; meta.textContent = `Rounds ${p.rounds} • ${p.blocks.length} blocks`;
      left.append(name, meta);
      const right = document.createElement('div'); right.className='inline';
      const loadBtn = document.createElement('button'); loadBtn.textContent='Load'; loadBtn.className='secondary'; loadBtn.onclick=()=>{
        title = p.name; els.title.value = title;
        rounds = p.rounds; els.rounds.value = rounds; els.roundTot.textContent = rounds;
        blocks = p.blocks.map(b=>({...b}));
        localStorage.setItem(LS_SELECTED, p.id);
        resetAll(); renderBlocks();
        els.tabTrain.click();
      };
      const delBtn = document.createElement('button'); delBtn.textContent='Delete'; delBtn.className='secondary'; delBtn.onclick=()=>{
        const next = loadPrograms().filter(x=>x.id!==p.id);
        savePrograms(next); renderProgramList();
        const sel = localStorage.getItem(LS_SELECTED); if (sel===p.id) localStorage.removeItem(LS_SELECTED);
      };
      right.append(loadBtn, delBtn);
      top.append(left, right);
      card.appendChild(top);
      els.programList.appendChild(card);
    });
  }

  // ---------- Initial ----------
  renderBlocks();
  resetAll();
  updateUI();
})();