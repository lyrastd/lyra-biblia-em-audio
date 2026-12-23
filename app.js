'use strict';
/* Lyra — Bíblia em áudio (site). Mesmas funções e mesma nuvem do app:
   configuração remota em fontes.json do repo lyrastd/lyra-biblia-em-audio,
   pacotes de livro em GitHub Releases (em partes), vozes Faber e Beatriz.
   Sem a narração pronta, a reserva honesta é a voz do navegador. */
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const CONFIG_URL='https://raw.githubusercontent.com/lyrastd/lyra-biblia-em-audio/main/fontes.json';
const DEFAULT_CONFIG={releasesBaseUrl:'https://github.com/lyrastd/lyra-biblia-em-audio/releases/download',vozesDisponiveis:['faber'],modelosDisponiveis:['faber','beatriz'],modeloTamanhosBytes:{faber:67354137,beatriz:98678591},partesReleases:{manifesto:'manifesto-partes.json'}};
const THEMES=[['padrao','Padrão'],['madeira','Madeira'],['couro','Couro'],['escuro','Escuro'],['deepblue','Deep Blue com dourado'],['pergaminho','Pergaminho'],['bordo','Bordô com dourado'],['esmeralda','Esmeralda']];
const COLORS=['amarelo','verde','azul','rosa','laranja','roxo'];
const COLOR_HEX={amarelo:'#ffe58a',verde:'#b9e4c0',azul:'#bdd8f5',rosa:'#f6c6da',laranja:'#fbd9ae',roxo:'#dacbf2'};
const store={get(k,d){try{const v=localStorage.getItem('lyra.'+k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem('lyra.'+k,JSON.stringify(v))}catch(e){}}};
let bible=null, config=DEFAULT_CONFIG;
let state=Object.assign({book:'GEN',chapter:1,word:0,voice:'faber',theme:'deepblue',font:19,speed:1,welcomed:false},store.get('state',{}));
let marks=store.get('marks',[]); // {id,book,chapter,startWord,endWord,startVerse,endVerse,text,color,note,anchor}
let pages=[], pageIndex=0, chapterWords=[], markMode=false, selection=null, selectedColor='amarelo';
let audio=new Audio(), timings=null, playing=false, usingBrowserVoice=false, utterance=null, browserWordTimer=null;
let chapterCache={}; // voice/book/chapter -> {url,timings}
const saveState=()=>store.set('state',state);
const saveMarks=()=>store.set('marks',marks);
const isMobile=()=>matchMedia('(max-width:899px)').matches;
function status(msg){$('#status').textContent=msg||''}
function esc(s){return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function fmtTime(s){s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0')}
function fmtMB(b){return (b/1e6).toFixed(1).replace('.',',')+' MB'}

/* ---------- Bíblia ---------- */
function parseBible(text){
  const books=[];let book=null,chapter=null;
  for(const line of text.split('\n')){
    const p=line.split('\t');
    if(p[0]==='BOOK'){book={id:p[1],name:p[2],abbr:p[3]||'',order:books.length+1,chapters:[]};books.push(book)}
    else if(p[0]==='CH'){chapter={number:+p[1],verses:[]};book.chapters.push(chapter)}
    else if(p[0]==='V'){chapter.verses.push({number:+p[1],text:p.slice(2).join('\t')})}
  }
  return {books,byId:Object.fromEntries(books.map(b=>[b.id,b]))};
}
const curBook=()=>bible.byId[state.book]||bible.books[0];
const curChapter=()=>curBook().chapters.find(c=>c.number===state.chapter)||curBook().chapters[0];
function buildChapterWords(){
  chapterWords=[];
  for(const v of curChapter().verses){
    const words=v.text.split(/\s+/).filter(Boolean);
    words.forEach((w,i)=>chapterWords.push({text:w,verse:v.number,first:i===0,index:chapterWords.length}));
  }
}

/* ---------- Paginação (sem rolagem, como livro físico) ---------- */
function paginate(){
  buildChapterWords();
  const pageText=$('#pageText');
  const availH=Math.max(420,pageText.clientHeight-10), availW=Math.max(280,pageText.clientWidth);
  const meas=document.createElement('div');
  meas.style.cssText=`position:absolute;visibility:hidden;width:${availW}px;font-size:${state.font}px;line-height:1.72;text-align:justify;font-family:Georgia,serif`;
  document.body.appendChild(meas);
  pages=[];let start=0;
  const titleH=state.chapter?0:0;
  while(start<chapterWords.length){
    let lo=start+1,hi=chapterWords.length,best=start+1;
    const fits=end=>{
      let html=start===0?`<div class="chapter-title">${esc(curBook().name)} ${state.chapter}</div>`:'';
      let lastVerse=0;
      for(let i=start;i<end;i++){const w=chapterWords[i];if(w.first)html+=`<span class="verse-num">${w.verse}</span>`;html+=esc(w.text)+' '}
      meas.innerHTML=html;return meas.scrollHeight<=availH;
    };
    if(fits(hi)){best=hi}
    else{while(lo<=hi){const mid=(lo+hi)>>1;if(fits(mid)){best=mid;lo=mid+1}else hi=mid-1}}
    pages.push({start,end:best});start=best;
  }
  meas.remove();
  pageIndex=Math.max(0,pages.findIndex(p=>state.word>=p.start&&state.word<p.end));
  if(pageIndex<0)pageIndex=0;
}
function markFor(wordIdx){
  return marks.find(m=>m.book===state.book&&m.chapter===state.chapter&&wordIdx>=m.startWord&&wordIdx<=m.endWord);
}
function renderPage(){
  const p=pages[pageIndex];if(!p)return;
  $('#pageRef').textContent=`${curBook().name} ${state.chapter}`;
  $('#playerRef').textContent=`${curBook().name} ${state.chapter}`;
  $('#pageNum').textContent=`${pageIndex+1} / ${pages.length}`;
  let html=p.start===0?`<div class="chapter-title">${esc(curBook().name)} ${state.chapter}</div>`:'';
  for(let i=p.start;i<p.end;i++){
    const w=chapterWords[i],m=markFor(i);
    if(w.first)html+=`<span class="verse-num">${w.verse}</span>`;
    let cls='w';if(m)cls+=' marked-'+m.color;
    if(selection&&i>=selection.start&&i<=selection.end)cls+=' selected';
    if(i===state.word&&playing)cls+=' reading';
    html+=`<span class="${cls}" data-i="${i}">${esc(w.text)}</span> `;
  }
  const el=$('#pageText');el.style.fontSize=state.font+'px';el.innerHTML=html;
  $('#homeContinueSub').textContent=`${curBook().name} ${state.chapter}`;
  saveState();
}
function goToWord(word,opts={}){
  state.word=Math.max(0,Math.min(word,chapterWords.length-1));
  const idx=pages.findIndex(p=>state.word>=p.start&&state.word<p.end);
  if(idx>=0&&idx!==pageIndex){flipTo(idx,opts.direction||(idx>pageIndex?1:-1))}else renderPage();
  if(opts.play)playFromWord(state.word);
}
function flipTo(idx,dir=1){
  const flip=$('#pageFlip');
  pageIndex=idx;renderPage();
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  flip.hidden=false;flip.style.transition='none';
  flip.style.transform=dir>0?'rotateY(0deg)':'rotateY(-180deg)';
  flip.style.opacity='0.92';
  requestAnimationFrame(()=>{flip.style.transition='transform .55s ease,opacity .55s ease';
    flip.style.transform=dir>0?'rotateY(-180deg)':'rotateY(0deg)';flip.style.opacity='0';
    setTimeout(()=>{flip.hidden=true},580);});
}
function nextPage(){
  if(pageIndex<pages.length-1){flipTo(pageIndex+1,1);state.word=pages[pageIndex].start;renderPage();return}
  const book=curBook(),ci=book.chapters.findIndex(c=>c.number===state.chapter);
  if(ci<book.chapters.length-1)openChapter(state.book,book.chapters[ci+1].number,0);
  else{const bi=bible.books.indexOf(book);if(bi<bible.books.length-1)openChapter(bible.books[bi+1].id,1,0)}
}
function prevPage(){
  if(pageIndex>0){flipTo(pageIndex-1,-1);state.word=pages[pageIndex].start;renderPage();return}
  const book=curBook(),ci=book.chapters.findIndex(c=>c.number===state.chapter);
  if(ci>0)openChapter(state.book,book.chapters[ci-1].number,0,true);
  else{const bi=bible.books.indexOf(book);if(bi>0){const pb=bible.books[bi-1];openChapter(pb.id,pb.chapters[pb.chapters.length-1].number,0,true)}}
}
function openChapter(bookId,chapter,word=0,lastPage=false){
  stopAudio();
  state.book=bookId;state.chapter=chapter;state.word=word;
  paginate();
  if(lastPage){pageIndex=pages.length-1;state.word=pages[pageIndex].start}
  renderPage();renderBooks();updateVoiceUI();
}

/* ---------- Áudio: mesma nuvem do app ---------- */
async function loadConfig(){
  try{const r=await fetch(CONFIG_URL,{cache:'no-cache'});if(r.ok){const c=await r.json();if(c&&c.releasesBaseUrl)config=Object.assign({},DEFAULT_CONFIG,c)}}catch(e){}
}
function voiceAvailable(){return (config.vozesDisponiveis||[]).includes(state.voice)}
function packageName(){const b=curBook();return `${state.voice}-${String(b.order).padStart(2,'0')}-${b.id}.zip`}
async function sha256Hex(buf){const h=await crypto.subtle.digest('SHA-256',buf);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')}
/* Baixa o pacote do livro em partes, remonta e confere, como no app. */
async function downloadBookPackage(onProgress){
  const base=`${config.releasesBaseUrl.replace(/\/$/,'')}/audio-${state.voice}-v1`;
  const manName=(config.partesReleases&&config.partesReleases.manifesto)||'manifesto-partes.json';
  const mr=await fetch(`${base}/${manName}`);
  if(!mr.ok)throw new Error('manifesto indisponível');
  const manifest=await mr.json();
  const entry=(manifest.arquivos||[]).find(a=>a.nome===packageName());
  if(!entry)throw new Error('livro ainda não publicado');
  const parts=[];let done=0;
  for(const part of entry.partes){
    const r=await fetch(`${base}/${part.nome}`);
    if(!r.ok)throw new Error('parte indisponível');
    const buf=await r.arrayBuffer();
    if(buf.byteLength!==part.tamanhoBytes||await sha256Hex(buf)!==part.sha256)throw new Error('parte não confere');
    parts.push(new Uint8Array(buf));done+=buf.byteLength;
    if(onProgress)onProgress(done,entry.tamanhoBytes);
  }
  const whole=new Uint8Array(entry.tamanhoBytes);let off=0;
  for(const p of parts){whole.set(p,off);off+=p.length}
  if(await sha256Hex(whole.buffer)!==entry.sha256)throw new Error('pacote não confere');
  return whole.buffer;
}
/* Leitor mínimo de zip (guardado ou comprimido), sem biblioteca externa. */
async function unzipEntries(buf){
  const view=new DataView(buf),bytes=new Uint8Array(buf);
  let eocd=-1;
  for(let i=bytes.length-22;i>=0;i--){if(view.getUint32(i,true)===0x06054b50){eocd=i;break}}
  if(eocd<0)throw new Error('pacote inválido');
  const count=view.getUint16(eocd+10,true);let off=view.getUint32(eocd+16,true);
  const entries={};
  for(let n=0;n<count;n++){
    if(view.getUint32(off,true)!==0x02014b50)break;
    const method=view.getUint16(off+10,true),compSize=view.getUint32(off+20,true);
    const nameLen=view.getUint16(off+28,true),extraLen=view.getUint16(off+30,true),commentLen=view.getUint16(off+32,true);
    const localOff=view.getUint32(off+42,true);
    const name=new TextDecoder().decode(bytes.slice(off+46,off+46+nameLen));
    const lNameLen=view.getUint16(localOff+26,true),lExtraLen=view.getUint16(localOff+28,true);
    const dataStart=localOff+30+lNameLen+lExtraLen;
    entries[name]={method,data:bytes.slice(dataStart,dataStart+compSize)};
    off+=46+nameLen+extraLen+commentLen;
  }
  const out={};
  for(const [name,e] of Object.entries(entries)){
    if(e.method===0)out[name]=e.data.buffer;
    else if(e.method===8&&window.DecompressionStream){
      const stream=new Blob([e.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      out[name]=await new Response(stream).arrayBuffer();
    }
  }
  return out;
}
async function chapterAudio(){
  const key=`${state.voice}/${state.book}/${state.chapter}`;
  if(chapterCache[key])return chapterCache[key];
  if(!voiceAvailable())throw new Error('voz ainda não publicada');
  const pkgKey=`pkg/${state.voice}/${state.book}`;
  let files=chapterCache[pkgKey];
  if(!files){
    status('Baixando o livro para ouvir…');
    const zip=await downloadBookPackage((d,t)=>status(`Baixando o livro para ouvir… ${Math.round(d/t*100)}%`));
    files=await unzipEntries(zip);chapterCache[pkgKey]=files;
  }
  const audioBuf=files[`audio/${state.book}_${state.chapter}.m4a`];
  const timingBuf=files[`timings/${state.book}_${state.chapter}.json`];
  if(!audioBuf||!timingBuf)throw new Error('capítulo não encontrado no pacote');
  const result={url:URL.createObjectURL(new Blob([audioBuf],{type:'audio/mp4'})),
    timings:JSON.parse(new TextDecoder().decode(timingBuf))};
  chapterCache[key]=result;status('');
  return result;
}
function flatTimings(t){const out=[];for(const v of t.verses||[])for(const w of v.words||[])out.push(w);return out}
async function playFromWord(word){
  state.word=word;renderPage();
  try{
    const {url,timings:t}=await chapterAudio();
    timings=flatTimings(t);usingBrowserVoice=false;
    if(audio.src!==url)audio.src=url;
    audio.playbackRate=state.speed;
    const tw=timings[Math.min(word,timings.length-1)];
    audio.currentTime=tw?tw.startMs/1000:0;
    await audio.play();playing=true;updatePlayBtn();
    $('#pageSignal').textContent='· com internet';$('#voiceSignal').textContent='narração pronta · com internet';
  }catch(e){
    playBrowserVoice(word);
  }
}
function playBrowserVoice(word){
  usingBrowserVoice=true;timings=null;
  if(!('speechSynthesis' in window)){status('Este navegador não tem voz para ler. Com internet, a narração pronta toca aqui.');return}
  speechSynthesis.cancel();
  const text=chapterWords.slice(word).map(w=>w.text).join(' ');
  utterance=new SpeechSynthesisUtterance(text);utterance.lang='pt-BR';utterance.rate=state.speed;
  const voices=speechSynthesis.getVoices().filter(v=>v.lang&&v.lang.toLowerCase().startsWith('pt'));
  if(voices.length)utterance.voice=voices[0];
  playing=true;updatePlayBtn();
  $('#pageSignal').textContent='· voz do navegador';$('#voiceSignal').textContent='voz do navegador';
  status('A narração pronta ainda não está no ar para esta voz; lendo com a voz do navegador.');
  const startWord=word,startAt=Date.now();
  clearInterval(browserWordTimer);
  browserWordTimer=setInterval(()=>{
    if(!playing)return;
    const elapsed=(Date.now()-startAt)/1000*state.speed;
    const idx=Math.min(chapterWords.length-1,startWord+Math.floor(elapsed*2.4));
    if(idx!==state.word){state.word=idx;goToWord(idx)}
    $('#timeline').value=chapterWords.length?idx/chapterWords.length*1000:0;
    $('#timeLabel').textContent=fmtTime(elapsed);
  },250);
  utterance.onend=()=>{if(usingBrowserVoice){playing=false;clearInterval(browserWordTimer);updatePlayBtn()}};
  speechSynthesis.speak(utterance);
}
function stopAudio(){
  audio.pause();playing=false;clearInterval(browserWordTimer);
  if('speechSynthesis' in window)speechSynthesis.cancel();
  updatePlayBtn();renderPage();
}
function updatePlayBtn(){$('#playBtn').textContent=playing?'❚❚':'▶';$('#playBtn').setAttribute('aria-label',playing?'Pausar':'Ouvir')}
audio.addEventListener('timeupdate',()=>{
  if(usingBrowserVoice||!timings)return;
  const ms=audio.currentTime*1000;
  let idx=timings.findIndex(w=>ms>=w.startMs&&ms<w.endMs);
  if(idx<0)idx=timings.reduce((acc,w,i)=>ms>=w.startMs?i:acc,0);
  if(idx!==state.word){state.word=Math.min(idx,chapterWords.length-1);goToWord(state.word)}
  if(audio.duration)$('#timeline').value=audio.currentTime/audio.duration*1000;
  $('#timeLabel').textContent=fmtTime(audio.currentTime);
});
audio.addEventListener('ended',()=>{
  const book=curBook(),ci=book.chapters.findIndex(c=>c.number===state.chapter);
  if(ci<book.chapters.length-1){openChapter(state.book,book.chapters[ci+1].number,0);playFromWord(0)}
  else{const bi=bible.books.indexOf(book);if(bi<bible.books.length-1){openChapter(bible.books[bi+1].id,1,0);playFromWord(0)}else{playing=false;updatePlayBtn()}}
});
audio.addEventListener('pause',()=>{if(!usingBrowserVoice){playing=false;updatePlayBtn()}});
audio.addEventListener('play',()=>{playing=true;updatePlayBtn()});

/* ---------- Busca tolerante a erro (mesmas camadas do app) ---------- */
const ACCENTS={'á':'a','à':'a','â':'a','ã':'a','ä':'a','é':'e','è':'e','ê':'e','ë':'e','í':'i','ì':'i','î':'i','ï':'i','ó':'o','ò':'o','ô':'o','õ':'o','ö':'o','ú':'u','ù':'u','û':'u','ü':'u','ç':'c','ñ':'n'};
const norm=s=>s.toLowerCase().replace(/[áàâãäéèêëíìîïóòôõöúùûüçñ]/g,c=>ACCENTS[c]||c).replace(/[^a-z0-9]+/g,' ').trim().replace(/ +/g,' ');
let searchIndex=null,vocabIndex=null;
function buildSearchIndex(){
  searchIndex=[];vocabIndex=new Map();
  for(const b of bible.books)for(const c of b.chapters)for(const v of c.verses){
    const idx=searchIndex.length,n=norm(v.text),tokens=n.split(' ');
    searchIndex.push({book:b.id,bookName:b.name,chapter:c.number,verse:v.number,text:v.text,n,tokens});
    for(const t of new Set(tokens)){if(!vocabIndex.has(t))vocabIndex.set(t,[]);vocabIndex.get(t).push(idx)}
  }
}
function damerau(a,b){
  const d=Array.from({length:a.length+1},(_,i)=>[i,...Array(b.length).fill(0)]);
  for(let j=0;j<=b.length;j++)d[0][j]=j;
  for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
    const cost=a[i-1]===b[j-1]?0:1;
    d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+cost);
    if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);
  }
  return d[a.length][b.length];
}
const simCache=new Map();
function tokenSim(a,b){
  if(a===b)return 1;if(!a||!b)return 0;
  const key=a+'|'+b;if(simCache.has(key))return simCache.get(key);
  const result=tokenSimRaw(a,b);simCache.set(key,result);return result;
}
function tokenSimRaw(a,b){
  const maxLen=Math.max(a.length,b.length),minLen=Math.min(a.length,b.length);
  const edit=1-damerau(a,b)/maxLen;
  const grams=(s,n)=>{const out=new Set();if(s.length<n){out.add(s);return out}for(let i=0;i<=s.length-n;i++)out.add(s.slice(i,i+n));return out};
  const dice=(x,y)=>{let inter=0;x.forEach(g=>{if(y.has(g))inter++});return 2*inter/(x.size+y.size)};
  let run=0;for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++){let k=0;while(a[i+k]&&a[i+k]===b[j+k])k++;run=Math.max(run,k)}
  let sim=edit*.55+(dice(grams(a,2),grams(b,2))*.7+dice(grams(a,3),grams(b,3))*.3)*.25+(run/maxLen)*.20;
  if(a.startsWith(b)||b.startsWith(a))sim=Math.max(sim,minLen/maxLen*.92);
  sim*=.55+.45*(minLen/maxLen);
  return Math.min(sim,.99);
}
const ALIASES={joao:'JHN',mateus:'MAT',marcos:'MRK',lucas:'LUK',salmos:'PSA',genesis:'GEN',exodo:'EXO',proverbios:'PRO',isaias:'ISA',apocalipse:'REV',atos:'ACT',romanos:'ROM',hebreus:'HEB',tiago:'JAS',judas:'JUD',gn:'GEN',ex:'EXO',lv:'LEV',nm:'NUM',dt:'DEU',js:'JOS',jz:'JDG',rt:'RUT','1sm':'1SA','2sm':'2SA','1rs':'1KI','2rs':'2KI','1cr':'1CH','2cr':'2CH',ed:'EZR',ne:'NEH',et:'EST',jo:'JHN',sl:'PSA',salmo:'PSA',pv:'PRO',ec:'ECC',ct:'SNG',cantares:'SNG',is:'ISA',jr:'JER',lm:'LAM',ez:'EZK',dn:'DAN',os:'HOS',jl:'JOL',am:'AMO',ob:'OBA',jn:'JON',jonas:'JON',mq:'MIC',na:'NAM',hc:'HAB',sf:'ZEP',ag:'HAG',zc:'ZEC',ml:'MAL',mt:'MAT',mc:'MRK',lc:'LUK',at:'ACT',rm:'ROM','1co':'1CO','2co':'2CO',gl:'GAL',ef:'EPH',fp:'PHP',cl:'COL','1ts':'1TH','2ts':'2TH','1tm':'1TI','2tm':'2TI',tt:'TIT',fm:'PHM',hb:'HEB',tg:'JAS','1pe':'1PE','2pe':'2PE','1jo':'1JN','2jo':'2JN','3jo':'3JN',jd:'JUD',ap:'REV'};
function parseReference(q){
  const aliases=[];
  for(const b of bible.books){aliases.push([norm(b.name),b.id]);const short=norm(b.name).replace(/^(livro dos|livro de|evangelho de|carta de) /,'');if(short!==norm(b.name))aliases.push([short,b.id]);if(b.abbr)aliases.push([norm(b.abbr),b.id])}
  for(const [a,id] of Object.entries(ALIASES))aliases.push([a,id]);
  aliases.sort((x,y)=>y[0].length-x[0].length);
  for(const [alias,id] of aliases){
    if(q===alias)return{book:id,chapter:1,verse:1};
    if(q.startsWith(alias+' ')){
      const rest=q.slice(alias.length).trim().split(' ');
      if(rest.length<=2&&rest.every(x=>/^\d+$/.test(x))){
        const book=bible.byId[id],ch=+rest[0];
        if(book.chapters.some(c=>c.number===ch))return{book:id,chapter:ch,verse:+(rest[1]||1)};
      }
    }
  }
  return null;
}
function search(query,limit=60){
  const q=norm(query);if(!q)return[];
  if(!searchIndex)buildSearchIndex();
  const qt=q.split(' '),hits=[];
  const ref=parseReference(q);
  if(ref){const b=bible.byId[ref.book],c=b.chapters.find(x=>x.number===ref.chapter),v=c.verses.find(x=>x.number===ref.verse)||c.verses[0];
    hits.push({book:ref.book,bookName:b.name,chapter:ref.chapter,verse:v.number,text:v.text,score:10000,word:0});}
  const candidates=new Set();
  searchIndex.forEach((iv,i)=>{if(iv.n.includes(q))candidates.add(i)});
  for(const t of qt)if(qt.length===1||t.length>=3)(vocabIndex.get(t)||[]).forEach(i=>candidates.add(i));
  if(candidates.size<2000)for(const t of qt){
    if(t.length>=3)for(const vocab of vocabIndex.keys())
      if(vocab.startsWith(t))vocabIndex.get(vocab).forEach(i=>candidates.add(i));
  }
  // Tolerância a erro só quando o exato não basta: mantém a busca rápida.
  if(candidates.size<300)for(const t of qt){
    if(t.length<3)continue;
    for(const vocab of vocabIndex.keys())
      if(Math.abs(vocab.length-t.length)<=3&&tokenSim(t,vocab)>=.55)
        vocabIndex.get(vocab).forEach(i=>candidates.add(i));
  }
  let exactHits=0;
  const allTokenSet=new Set();
  if(qt.length>1){
    const lists=qt.map(t=>vocabIndex.get(t)||[]).sort((a,b)=>a.length-b.length);
    if(lists.length&&lists[0].length){const rest=lists.slice(1).map(l=>new Set(l));
      for(const i of lists[0])if(rest.every(s=>s.has(i)))allTokenSet.add(i)}
  }
  for(const ci of candidates){
    const iv=searchIndex[ci];
    let score=null,word=0;
    if(qt.length>1&&iv.n.includes(q)){score=9000;word=Math.max(0,iv.tokens.indexOf(qt[0]))}
    else if(qt.length===1&&iv.tokens.includes(qt[0])){score=9000-iv.tokens.length*.1;word=iv.tokens.indexOf(qt[0])}
    else if(allTokenSet.has(ci)){score=7500-iv.tokens.length*.1;word=iv.tokens.indexOf(qt[0])}
    else if(exactHits<=80&&qt.every(t=>iv.tokens.some(x=>x.startsWith(t)))&&qt.some(t=>t.length>=3)){score=6200;word=iv.tokens.findIndex(x=>x.startsWith(qt[0]))}
    else if(exactHits<=80){
      let sum=0,bestPos=0,strong=0;
      for(const t of qt){let best=0,bp=0;iv.tokens.forEach((x,i)=>{if(Math.abs(x.length-t.length)<=3){const s=tokenSim(t,x);if(s>best){best=s;bp=i}}});
        sum+=best;if(best>=.55){strong++;if(!bestPos)bestPos=bp}}
      const avg=sum/qt.length;
      if(avg>=.55||(qt.length>1&&avg>=.50&&strong*2>=qt.length)){score=1000+avg*4000;word=bestPos}
    }
    if(score!==null){if(score>=6000)exactHits++;hits.push({...iv,score,word:Math.max(0,word)});if(exactHits>250)break}
  }
  // Marcações, observações e âncoras também entram na busca.
  for(const m of marks){
    const hay=norm(`${m.anchor||''} ${m.note||''} ${m.text}`);
    if(qt.every(t=>hay.includes(t))||hay.includes(q))
      hits.push({book:m.book,bookName:bible.byId[m.book].name,chapter:m.chapter,verse:m.startVerse,text:m.text,score:8600,word:m.startWord,note:m.note||m.anchor||'marcação'});
  }
  return hits.sort((a,b)=>b.score-a.score).slice(0,limit);
}
function verseWordOffset(bookId,chapter,verse,wordInVerse=0){
  const b=bible.byId[bookId],c=b.chapters.find(x=>x.number===chapter);let idx=0;
  for(const v of c.verses){const n=v.text.split(/\s+/).filter(Boolean).length;if(v.number===verse)return idx+Math.min(wordInVerse,n-1);idx+=n}
  return 0;
}

/* ---------- Painéis: livros, busca, marcações, ajustes ---------- */
function renderBooks(){
  $('#bookList').innerHTML=bible.books.map(b=>
    `<button data-book="${b.id}" class="${b.id===state.book?'current':''}">${esc(b.name)}</button>`).join('');
  $$('#bookList button').forEach(btn=>btn.onclick=()=>showChapters(btn.dataset.book));
}
function showChapters(bookId){
  const b=bible.byId[bookId];
  const grid=$('#chapterGrid');grid.hidden=false;$('#bookList').hidden=true;
  grid.innerHTML=`<button class="back">‹ Livros</button><h3>${esc(b.name)}</h3>`+
    b.chapters.map(c=>`<button data-ch="${c.number}" class="${bookId===state.book&&c.number===state.chapter?'current':''}">${c.number}</button>`).join('');
  grid.querySelector('.back').onclick=()=>{grid.hidden=true;$('#bookList').hidden=false};
  grid.querySelectorAll('[data-ch]').forEach(btn=>btn.onclick=()=>{
    openChapter(bookId,+btn.dataset.ch,0);closeSheet();showRead();
  });
  if(isMobile())openSheet('Livros e capítulos',grid.cloneNode(true),el=>{
    el.querySelector('.back').onclick=()=>openSheet('Livros e capítulos',booksSheetHtml(),wireBooksSheet);
    el.querySelectorAll('[data-ch]').forEach(btn=>btn.onclick=()=>{openChapter(bookId,+btn.dataset.ch,0);closeSheet();showRead()});
  });
}
function booksSheetHtml(){return `<div class="book-list">${bible.books.map(b=>`<button data-book="${b.id}">${esc(b.name)}</button>`).join('')}</div>`}
function wireBooksSheet(el){el.querySelectorAll('[data-book]').forEach(btn=>btn.onclick=()=>showChapters(btn.dataset.book))}
function resultsHtml(hits){
  if(!hits.length)return '<p class="hint">Nada encontrado. Tente outra palavra ou uma referência como “João 3 16”.</p>';
  return hits.map((h,i)=>`<button class="result" data-hit="${i}"><strong>${esc(h.bookName)} ${h.chapter}:${h.verse}</strong>${esc(h.text)}${h.note?`<small>${esc(h.note)}</small>`:''}</button>`).join('');
}
function wireResults(el,hits){
  el.querySelectorAll('[data-hit]').forEach(btn=>btn.onclick=()=>{
    const h=hits[+btn.dataset.hit];
    openChapter(h.book,h.chapter,verseWordOffset(h.book,h.chapter,h.verse,h.word||0));
    closeSheet();showRead();
  });
}
function renderMarks(el){
  const target=el||$('#marksList');
  if(!marks.length){target.innerHTML='<p class="hint">Nenhuma marcação ainda. Toque em “Marcar” e arraste sobre as palavras.</p>';return}
  target.innerHTML=marks.slice().reverse().map(m=>
    `<div class="result"><strong>${esc(bible.byId[m.book].name)} ${m.chapter}:${m.startVerse}${m.endVerse!==m.startVerse?'–'+m.endVerse:''}</strong>${esc(m.text)}
     ${m.anchor?`<small>⚓ ${esc(m.anchor)}</small>`:''}${m.note?`<small>${esc(m.note)}</small>`:''}
     <small><button class="linklike" data-open-mark="${m.id}">Abrir</button> · <button class="linklike" data-del-mark="${m.id}">Remover</button></small></div>`).join('');
  target.querySelectorAll('[data-open-mark]').forEach(b=>b.onclick=()=>{
    const m=marks.find(x=>x.id==b.dataset.openMark);openChapter(m.book,m.chapter,m.startWord);closeSheet();showRead()});
  target.querySelectorAll('[data-del-mark]').forEach(b=>b.onclick=()=>{
    marks=marks.filter(x=>x.id!=b.dataset.delMark);saveMarks();renderMarks(el);renderPage()});
}
function settingsHtml(){
  return `<div class="settings-group"><h3>Voz</h3><div class="voice-choice">
    <button data-voice="faber" class="voice-btn ${state.voice==='faber'?'active':''}">Faber · voz masculina</button>
    <button data-voice="beatriz" class="voice-btn ${state.voice==='beatriz'?'active':''}">Beatriz · voz feminina${voiceAvailable()||state.voice!=='beatriz'?'':' · narração a caminho'}</button>
    <p class="hint">Com internet, a narração pronta toca palavra por palavra no instante exato. No navegador, baixar a voz completa para ouvir sem internet ainda não está disponível; sem internet, a leitura usa a voz do navegador.</p></div></div>
  <div class="settings-group"><h3>Tema</h3><div class="theme-grid">
    ${THEMES.map(([id,name])=>`<button data-theme="${id}" class="${state.theme===id?'active':''}">${name}</button>`).join('')}</div></div>
  <div class="settings-group"><h3>Tamanho da letra</h3>
    <input id="fontRange" type="range" min="15" max="27" step="1" value="${state.font}" style="width:100%"></div>
  <div class="settings-group"><h3>Como usar</h3><button class="ghost" id="helpAgain">Ver o passeio de boas-vindas</button></div>
  <p class="hint">Texto: Bíblia Livre. Vozes geradas para este projeto; Faber com crédito ao projeto Piper, Beatriz com crédito à Canora.</p>`;
}
function wireSettings(el){
  el.querySelectorAll('[data-voice]').forEach(b=>b.onclick=()=>setVoice(b.dataset.voice));
  el.querySelectorAll('[data-theme]').forEach(b=>b.onclick=()=>{state.theme=b.dataset.theme;document.body.dataset.theme=state.theme;saveState();if(el.id==='settingsPane')renderSettings();else{el.innerHTML=settingsHtml();wireSettings(el)}paginate();renderPage()});
  const fr=el.querySelector('#fontRange');if(fr)fr.oninput=()=>{state.font=+fr.value;saveState();paginate();renderPage()};
  const h=el.querySelector('#helpAgain');if(h)h.onclick=()=>{closeSheet();startWelcome()};
}
function renderSettings(){$('#settingsPane').innerHTML=settingsHtml();wireSettings($('#settingsPane'))}
function setVoice(v){state.voice=v;saveState();stopAudio();updateVoiceUI();renderSettings();status(v==='beatriz'&&!voiceAvailable()?'A narração da Beatriz ainda está a caminho; por enquanto a leitura usa a voz do navegador.':'')}
function updateVoiceUI(){
  $$('.voice-btn').forEach(b=>b.classList.toggle('active',b.dataset.voice===state.voice));
  $('#voiceSignal').textContent=voiceAvailable()?'narração pronta · com internet':'voz do navegador';
}
function showPanel(name){
  $$('.side-nav button').forEach(b=>b.classList.toggle('active',b.dataset.panel===name));
  $$('.side-body [data-pane]').forEach(p=>p.hidden=p.dataset.pane!==name);
  if(name==='marks')renderMarks();
  if(name==='settings')renderSettings();
  if(name==='books'){renderBooks();$('#chapterGrid').hidden=true;$('#bookList').hidden=false}
}
function openSheet(title,content,wire){
  $('#sheetTitle').textContent=title;
  const body=$('#sheetBody');
  if(typeof content==='string')body.innerHTML=content;else{body.innerHTML='';body.appendChild(content)}
  $('#sheet').hidden=false;$('#sheetBackdrop').hidden=false;
  if(wire)wire(body);
}
function closeSheet(){$('#sheet').hidden=true;$('#sheetBackdrop').hidden=true}
function showRead(){$('#home').hidden=true;$('#app').hidden=false;requestAnimationFrame(()=>{paginate();renderPage()})}
function showHome(){if(isMobile()){$('#app').hidden=true;$('#home').hidden=false;$('#homeContinueSub').textContent=`${curBook().name} ${state.chapter}`}}
function go(dest){
  if(dest==='home')return showHome();
  showRead();
  if(dest==='read')return;
  if(isMobile()){
    if(dest==='books')openSheet('Livros e capítulos',booksSheetHtml(),wireBooksSheet);
    else if(dest==='search')openSheet('Buscar',`<div class="side-search" style="margin:0 0 12px"><input id="sheetSearch" type="search" placeholder="Texto ou referência…"></div><div id="sheetResults" class="results"><p class="hint">Erros de digitação são tolerados.</p></div>`,el=>{
      const input=el.querySelector('#sheetSearch');input.focus();
      input.oninput=()=>{const hits=search(input.value);const r=el.querySelector('#sheetResults');r.innerHTML=resultsHtml(hits);wireResults(r,hits)};
    });
    else if(dest==='marks')openSheet('Marcações','<div class="results"></div>',el=>renderMarks(el.querySelector('.results')));
    else if(dest==='settings')openSheet('Temas e ajustes',settingsHtml(),wireSettings);
    else if(dest==='help')startWelcome();
  }else showPanel(dest==='settings'?'settings':dest);
}

/* ---------- Boas-vindas / tutorial guiado ---------- */
const WELCOME=[
 ['Bem-vindo ao Lyra','Leia e ouça a Bíblia palavra por palavra. Arraste a página para virar, como num livro de papel. No computador, as setas do teclado também viram a página.'],
 ['Ouvir de onde quiser','Toque numa palavra para ouvir a partir dela. O destaque acompanha a palavra falada, e a linha do tempo leva você para qualquer ponto do capítulo.'],
 ['Marcar e anotar','Toque em “Marcar” e arraste sobre as palavras para pintar um trecho. Você pode acrescentar uma observação e uma âncora para achar depois.'],
 ['Buscar sem medo de errar','Busque por texto ou referência, como “Salmos 23”. Mesmo com erro de digitação, a busca encontra. Temas e tamanho da letra ficam nos ajustes.'],
 ['Áudio melhor com internet','Com internet, você ouve a narração pronta do Faber e da Beatriz, palavra por palavra no instante exato. Para garantir um áudio bom sem internet, no aplicativo dá para baixar a voz completa uma única vez. Aqui no navegador esse download ainda não está disponível; sem internet, a leitura usa a voz do navegador.'],
];
let welcomeStep=0;
function startWelcome(){welcomeStep=0;$('#welcome').hidden=false;$('#welcomeBackdrop').hidden=false;renderWelcome()}
function renderWelcome(){
  const [title,text]=WELCOME[welcomeStep];
  $('#welcomeTitle').textContent=title;$('#welcomeText').textContent=text;
  $('#welcomeVoice').hidden=welcomeStep!==WELCOME.length-1;
  $('#welcomeDots').innerHTML=WELCOME.map((_,i)=>`<i class="${i===welcomeStep?'on':''}"></i>`).join('');
  $('#welcomeNext').textContent=welcomeStep===WELCOME.length-1?'Começar a ler':'Continuar';
  updateVoiceUI();
}
function endWelcome(){state.welcomed=true;saveState();$('#welcome').hidden=true;$('#welcomeBackdrop').hidden=true;if(isMobile()&&$('#app').hidden)showHome()}

/* ---------- Interação com a página ---------- */
function wordFromEvent(e){const el=e.target.closest('.w');return el?+el.dataset.i:null}
let drag=null;
function bindPage(){
  const el=$('#pageText');
  el.addEventListener('pointerdown',e=>{
    const w=wordFromEvent(e);
    drag={x:e.clientX,y:e.clientY,word:w,moved:false,marking:markMode&&w!==null};
    if(drag.marking){selection={start:w,end:w};renderPage()}
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove',e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x;
    if(Math.abs(dx)>8)drag.moved=true;
    if(drag.marking){
      const under=document.elementFromPoint(e.clientX,e.clientY);
      const wEl=under&&under.closest?under.closest('.w'):null;
      if(wEl){const w=+wEl.dataset.i;selection={start:Math.min(drag.word,w),end:Math.max(drag.word,w)};renderPage()}
    }else if(drag.moved){
      const flip=$('#pageFlip');flip.hidden=false;flip.style.transition='none';
      const ratio=Math.max(-1,Math.min(1,dx/el.clientWidth));
      flip.style.transform=`rotateY(${ratio<0?ratio*150:-ratio*30}deg)`;
      flip.style.opacity=String(Math.abs(ratio)*.85);
    }
  });
  el.addEventListener('pointerup',e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,wasMarking=drag.marking,wasMoved=drag.moved,word=drag.word;
    drag=null;$('#pageFlip').hidden=true;
    if(wasMarking){if(selection)openMarkMenu();return}
    if(wasMoved&&Math.abs(dx)>60){dx<0?nextPage():prevPage();return}
    if(word!==null){state.word=word;renderPage();playFromWord(word)}
  });
  el.addEventListener('pointercancel',()=>{drag=null;$('#pageFlip').hidden=true});
}
function openMarkMenu(){
  $('#markMenu').hidden=false;
  $('#markColors').innerHTML=COLORS.map(c=>`<button data-color="${c}" style="background:${COLOR_HEX[c]}" class="${c===selectedColor?'active':''}" aria-label="${c}"></button>`).join('');
  $$('#markColors button').forEach(b=>b.onclick=()=>{selectedColor=b.dataset.color;openMarkMenu()});
}
function selectionText(){return chapterWords.slice(selection.start,selection.end+1).map(w=>w.text).join(' ')}
function selectionRef(){const a=chapterWords[selection.start],b=chapterWords[selection.end];
  return `${curBook().name} ${state.chapter}:${a.verse}${b.verse!==a.verse?'–'+b.verse:''}`}
function closeMarkMenu(){$('#markMenu').hidden=true;selection=null;markMode=false;$('#markBtn').classList.remove('active');renderPage()}

/* ---------- Ligação geral ---------- */
function bind(){
  bindPage();
  $('#nextBtn').onclick=nextPage;$('#prevBtn').onclick=prevPage;
  $('#playBtn').onclick=()=>{
    if(playing){if(usingBrowserVoice){speechSynthesis.pause();playing=false;updatePlayBtn()}else audio.pause()}
    else if(usingBrowserVoice&&speechSynthesis.paused){speechSynthesis.resume();playing=true;updatePlayBtn()}
    else if(audio.src&&!usingBrowserVoice){audio.play()}
    else playFromWord(state.word);
  };
  $('#back15').onclick=()=>seekBy(-15);$('#fwd15').onclick=()=>seekBy(15);
  $('#timeline').oninput=e=>{
    const ratio=e.target.value/1000;
    if(!usingBrowserVoice&&audio.duration)audio.currentTime=ratio*audio.duration;
    else goToWord(Math.floor(ratio*(chapterWords.length-1)));
  };
  $('#speed').onchange=e=>{state.speed=+e.target.value;audio.playbackRate=state.speed;saveState();if(playing&&usingBrowserVoice)playBrowserVoice(state.word)};
  $('#markBtn').onclick=()=>{markMode=!markMode;$('#markBtn').classList.toggle('active',markMode);status(markMode?'Arraste sobre as palavras para marcar o trecho.':'')};
  $('#markCancel').onclick=closeMarkMenu;
  $('#markSave').onclick=()=>{
    const a=chapterWords[selection.start],b=chapterWords[selection.end];
    marks.push({id:Date.now(),book:state.book,chapter:state.chapter,startWord:selection.start,endWord:selection.end,
      startVerse:a.verse,endVerse:b.verse,text:selectionText(),color:selectedColor,
      note:$('#noteInput').value.trim(),anchor:$('#anchorInput').value.trim()});
    saveMarks();$('#noteInput').value='';$('#anchorInput').value='';closeMarkMenu();renderMarks();status('Marcação guardada.');
  };
  $('#markCopy').onclick=async()=>{await navigator.clipboard.writeText(`“${selectionText()}” — ${selectionRef()}`);status('Trecho copiado.')};
  $('#markShare').onclick=async()=>{
    const text=`“${selectionText()}” — ${selectionRef()}`;
    if(navigator.share)await navigator.share({text});else{await navigator.clipboard.writeText(text);status('Trecho copiado para compartilhar.')}
  };
  $$('.side-nav button').forEach(b=>b.onclick=()=>showPanel(b.dataset.panel));
  let searchTimer;
  $('#sideSearch').addEventListener('input',e=>{
    clearTimeout(searchTimer);const value=e.target.value;
    searchTimer=setTimeout(()=>{showPanel('search');const hits=search(value);
      $('#searchResults').innerHTML=resultsHtml(hits);wireResults($('#searchResults'),hits)},220);
  });
  $$('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
  $$('.voice-btn').forEach(b=>b.onclick=()=>setVoice(b.dataset.voice));
  $('#homeBtn').onclick=showHome;
  $('#mobileSearchBtn').onclick=()=>go('search');
  $('#helpBtn').onclick=startWelcome;
  $('#sheetClose').onclick=closeSheet;$('#sheetBackdrop').onclick=closeSheet;
  $('#welcomeSkip').onclick=endWelcome;
  $('#welcomeNext').onclick=()=>{if(welcomeStep<WELCOME.length-1){welcomeStep++;renderWelcome()}else endWelcome()};
  document.addEventListener('keydown',e=>{
    if(e.target.matches('input,textarea,select'))return;
    if(e.key==='ArrowRight')nextPage();
    else if(e.key==='ArrowLeft')prevPage();
    else if(e.key===' '){e.preventDefault();$('#playBtn').click()}
    else if(e.key==='/'){e.preventDefault();if(isMobile())go('search');else $('#sideSearch').focus()}
    else if(e.key==='Escape'){closeSheet();if(!$('#welcome').hidden)endWelcome()}
  });
  let resizeTimer;addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('#app').hidden){paginate();renderPage()}},180)});
}
function seekBy(sec){
  if(!usingBrowserVoice&&audio.src)audio.currentTime=Math.max(0,audio.currentTime+sec);
  else goToWord(state.word+Math.round(sec*2.4));
}

/* ---------- Arranque ---------- */
(async function init(){
  document.body.dataset.theme=state.theme;
  $('#speed').value=String(state.speed);
  const [text]=await Promise.all([
    fetch('biblia.txt').then(r=>r.text()),
    loadConfig(),
  ]);
  bible=parseBible(text);
  bind();renderBooks();renderMarks();renderSettings();updateVoiceUI();
  buildChapterWords();paginate();renderPage();
  $('#loading').hidden=true;
  if(isMobile()){showHome()}else{$('#app').hidden=false;requestAnimationFrame(()=>{paginate();renderPage()})}
  if(!state.welcomed&&isMobile())startWelcome();
  if(window.requestIdleCallback)requestIdleCallback(()=>buildSearchIndex(),{timeout:4000});
  else setTimeout(buildSearchIndex,1500);
})();
