const fs=require('fs'), vm=require('vm');
const t=fs.readFileSync(require('path').join(__dirname,'..','web','dashboard.html'),'utf8');
const i=t.indexOf('var mk = (function(){'), j=t.indexOf('var mc=document.getElementById');
const corpo=t.slice(i,j);
if(i<0||j<0) throw new Error('trecho do mercado nao encontrado');

function montar(opts){
  const log={fetch:[],foco:[],vals:{},pressed:{},inter:new Set(),desenhos:0,fills:0};
  const ctx2d=new Proxy({},{get:(o,k)=>{
    if(k==='fillRect') return ()=>{log.fills++;};
    if(k==='clearRect') return ()=>{log.desenhos++;};
    if(k==='setLineDash') return ()=>{};
    if(k==='fillText') return ()=>{};
    if(k==='measureText') return ()=>({width:20});
    if(k in o) return o[k];
    return ()=>{};
  },set:(o,k,v)=>{o[k]=v; return true;}});
  function el(id, extras){
    const e=Object.assign({id, style:{}, atributos:{}, children:[], eventos:{},
      classList:{ c:new Set(), add(x){this.c.add(x)}, remove(x){this.c.delete(x)}, contains(x){return this.c.has(x)} },
      addEventListener(tipo,fn){ (this.eventos[tipo]=this.eventos[tipo]||[]).push(fn); },
      setAttribute(k,v){ this.atributos[k]=String(v); }, getAttribute(k){ return k in this.atributos?this.atributos[k]:null; },
      focus(){ log.foco.push(id); }, getBoundingClientRect(){ return {width:700,height:300,top:0,left:0}; },
      getContext(){ return ctx2d; },
      dispara(tipo,ev){ (this.eventos[tipo]||[]).forEach(f=>f.call(this, ev||{target:this})); },
      querySelectorAll(sel){
        if(sel==='[data-ativo]') return lista('data-ativo');
        if(sel==='[data-periodo]') return lista('data-periodo');
        if(sel==='button') return [...lista('data-ativo'), fechar, tentar];
        return [];
      },
      textContent:''}, extras||{});
    return e;
  }
  const abas=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'].map(a=>el('aba-'+a,{atributos:{'data-ativo':a}}));
  const pers=[['24h'],['7d']].map(([x])=>el('per-'+x,{atributos:{'data-periodo':x}}));
  function lista(kim){ return kim==='data-ativo'?abas:pers; }
  const btn=el('btnMercado'), fundo=el('mkFundo'), modal=el('mkModal');
  const fechar=el('mkFechar'), canvas=el('mkCanvas'), preco=el('mkPreco'), varb=el('mkVar');
  const estado=el('mkEstado'), estadoTxt=el('mkEstadoTxt'), tentar=el('mkTentar');
  const els={btnMercado:btn, mkFundo:fundo, mkModal:modal, mkFechar:fechar, mkCanvas:canvas, mkPreco:preco, mkVar:varb, mkEstado:estado, mkEstadoTxt:estadoTxt, mkTentar:tentar};
  const doc={ readyState:'complete', activeElement:null, body:{style:{}}, ouvintes:{},
    getElementById:(id)=>els[id]||null,
    addEventListener(tipo,fn){ (this.ouvintes[tipo]=this.ouvintes[tipo]||[]).push(fn); } };
  async function fetchFalso(url){
    log.fetch.push(url);
    const r=opts.respostas(url);
    if(r==='erro') return {ok:false,status:500,json:async()=>{throw new Error('x')}};
    return {ok:true,status:200,json:async()=>r};
  }
  const timers={seq:0};
  const ctxv={ console, Promise, Number, String, Array, Math, Infinity, NaN, isFinite, encodeURIComponent, Error, Date,
    document:doc, fetch:fetchFalso, devicePixelRatio:2,
    setInterval:(fn,ms)=>{ timers.seq++; const id={fn,ms,id:timers.seq}; log.inter.add(id); return id; },
    clearInterval:(id)=>{ log.inter.delete(id); },
    setTimeout:(fn,ms)=>{ timers.seq++; const id={fn,ms}; timers.ultimo=id; return id; },
    clearTimeout:()=>{}, addEventListener:(tipo,fn)=>{ (doc.ouvintes[tipo]=doc.ouvintes[tipo]||[]).push(fn); },
    location:{href:'https://exemplo/'} };
  ctxv.window=ctxv;
  vm.createContext(ctxv);
  vm.runInContext(corpo + '\nthis.__mk=mk;', ctxv);
  return {mk:ctxv.__mk, doc, log, els, abas, pers, teclar:(k,shift)=>{ (doc.ouvintes.keydown||[]).forEach(f=>f({key:k,shiftKey:!!shift,preventDefault(){}})); }, ticks:()=>[...log.inter]};
}
const espera=(n=30)=>new Promise(r=>setTimeout(r,n));
(async()=>{
  let f=0; const ok=(c,n)=>{ console.log((c?'OK   ':'FALHA')+' '+n); if(!c)f++; };
const vela=(o,c)=>[Date.now(),String(o),String(Math.max(o,c)*1.001),String(Math.min(o,c)*0.999),String(c),'1'];

  let m=montar({respostas:(u)=> u.includes('binance') ? [vela(100,110),vela(110,120)] : [vela(1,1)]});
  m.mk.abrir(); await espera();
  ok(m.els.mkModal.classList.contains('aberta'), 'abre o modal');
  ok(m.els.mkModal.getAttribute('aria-hidden')==='false', 'aria-hidden vira false');
  ok(m.log.foco.includes('mkFechar'), 'foco vai para o fechar');
  ok(m.els.mkPreco.textContent==='$ 120.0000', 'preco = ultimo close');
  ok(m.els.mkVar.textContent.startsWith('+20,00%'), 'variacao calculada primeiro open -> ultimo close');
  ok(m.log.desenhos>0 && m.log.fills>0, 'canvas pintado com corpo e pavio');
  ok(m.ticks().length===1 && m.ticks()[0].ms===60000, 'timer de 60 s armado uma vez');
  m.teclar('Escape');
  ok(!m.els.mkModal.classList.contains('aberta'), 'Esc fecha');
  ok(m.log.foco.includes('btnMercado'), 'foco volta ao botao Mercado');
  ok(m.ticks().length===0, 'fechar limpa o intervalo');

  m=montar({respostas:(u)=> u.includes('binance') ? 'erro' : [[Date.now()/1000, '1','3','1','2','9']]});
  m.mk.abrir(); await espera();
  ok(m.log.fetch.some(u=>u.includes('coinbase')&&u.includes('granularity=900')), 'binance falha -> usa coinbase 900');
  ok(m.els.mkPreco.textContent==='$ 2.0000', 'coinbase usa close na posicao 4');
  ok(m.log.fetch[0].includes('interval=15m')&&m.log.fetch[0].includes('limit=96'), 'binance 24h = 15m/96');

  m=montar({respostas:()=> 'erro'});
  m.mk.abrir(); await espera();
  ok(m.els.mkEstado.classList.contains('on') && m.els.mkEstadoTxt.textContent==='mercado indisponivel agora', 'duas falhas mostram indisponivel');

  m=montar({respostas:(u)=> u.includes('binance') ? [vela(100,90)] : [[1,'1','1','1','1','1']]});
  m.mk.abrir(); await espera();
  ok(m.els.mkVar.classList.contains('neg') && m.els.mkVar.textContent.startsWith('-10,00%'), 'queda fica negativa/vermelha');
  m.abas[3].dispara('click'); await espera();
  ok(m.abas[3].getAttribute('aria-selected')==='true' && m.abas[0].getAttribute('aria-selected')==='false', 'aba troca aria-selected');
  ok(m.log.fetch[m.log.fetch.length-1].includes('BNBUSDT'), 'aba troca o ativo');
  m.pers[1].dispara('click'); await espera();
  ok(m.log.fetch[m.log.fetch.length-1].includes('interval=1h')&&m.log.fetch[m.log.fetch.length-1].includes('limit=168'), '7d = 1h/168');
  ok(m.pers[1].getAttribute('aria-pressed')==='true', 'periodo marca aria-pressed');

  m=montar({respostas:()=> [{}, {}]});
  m.mk.abrir(); await espera();
  ok(m.els.mkPreco.textContent==='--', 'close nao numerico vira --');

  m=montar({respostas:()=> []});
  m.mk.abrir(); await espera();
  ok(m.els.mkEstado.classList.contains('on'), 'serie vazia cai no indisponivel');

  m=montar({respostas:(u)=> [vela(1,1)]});
  m.mk.abrir(); m.els.mkFundo.dispara('click');
  ok(!m.els.mkModal.classList.contains('aberta'), 'clique no fundo fecha');

  m=montar({respostas:()=> 'erro'});
  m.mk.abrir(); await espera();
  m.els.mkTentar.dispara('click'); await espera();
  ok(m.log.fetch.length>=3, 'tentar de novo refaz a busca');

  m=montar({respostas:(u)=> u.includes('binance') ? [vela(1,1)] : 'erro'});
  m.mk.abrir(); await espera();
  m.teclar('Tab'); m.teclar('Tab');
  ok(m.log.inter.size===1, 'Tab nao duplica timer');

  console.log(f?'FALHAS='+f:'FALHAS=0'); process.exit(f?1:0);
})();