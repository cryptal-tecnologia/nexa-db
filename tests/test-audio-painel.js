const fs = require('fs');
const t = fs.readFileSync('web/dashboard.html','utf8');
const i=t.indexOf("var audioMsg="), j=t.indexOf("(async function");
const corpo = i>-1 ? t.slice(i,j) : (()=>{throw new Error('trecho do audio nao encontrado')})();
const vm = require('vm');

function montar(opts){
  const log = { criados:0, play:0, volume:null, loop:null, falas:[], listeners:0, removidos:0, salvos:[] };
  const doc = { ouvintes:{}, addEventListener(tipo,fn){ this.ouvintes[tipo]=fn; log.listeners++; }, removeEventListener(tipo,fn){ if(this.ouvintes[tipo]===fn){ delete this.ouvintes[tipo]; log.listeners--; log.removidos++; } } };
  const els = { msg:{style:{}}, msgTxt:{textContent:''}, msgFechar:{onclick:null}, msgOuvir:{style:{}, onclick:null} };
  doc.getElementById=(id)=>els[id];
  class A {
    constructor(src){ this.src=src; log.criados++; this.ouv=[]; }
    addEventListener(e,f){ this.ouv.push([e,f]); }
    play(){ log.play++; return opts.rejeita ? Promise.reject(new Error('bloqueado')) : Promise.resolve(); }
    set volume(v){ log.volume=v; } get volume(){ return 1; }
    set loop(v){ log.loop=v; } get loop(){ return false; }
    get currentTime(){ return 5; } set currentTime(v){ this._c=v; }
    dispara(e){ (this.ouv.find(x=>x[0]===e)||[0,()=>{}])[1](); }
  }
  function Fala(texto){ this.texto=texto; }
  const voz = { getVoices:()=>opts.vozes, cancel:()=>{}, speak:(u)=>{ log.falas.push(u); }, addEventListener:()=>{} };
  const ctx = {
    console, Promise, String, Array, Number, RegExp, Error,
    SRC:'https://exemplo/web',
    Audio: function(src){ const a=new A(src); ctx.ultimo=a; return a; },
    document: doc,
    localStorage:{ getItem:()=>opts.salvo||null, setItem:(k,v)=>log.salvos.push(v) },
    window:{ speechSynthesis: voz, SpeechSynthesisUtterance: Fala },
    SpeechSynthesisUtterance: Fala,
    speechSynthesis: voz,
    fetch: async()=>({ ok:true, json: async()=>opts.linhas }),
    H:{}, SB_URL:'https://sb', encodeURIComponent, localHost:null
  };
  vm.createContext(ctx);
  vm.runInContext(corpo + '\nthis.carregarMensagem=carregarMensagem;', ctx);
  return { ctx, els, log };
}

(async()=>{
  let falhas=0; const ok=(c,n)=>{ console.log((c?'OK   ':'FALHA')+' '+n); if(!c) falhas++; };
  const ptVoz={lang:'pt-BR',name:'dora'}, enVoz={lang:'en-US',name:'x'};
  const espera=()=>new Promise(r=>setTimeout(r,25));

  let a=montar({linhas:[{texto:'oi',audio:null}], vozes:[ptVoz]});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.log.criados===0 && a.log.falas.length===0, 'linha sem audio: nada toca');

  a=montar({linhas:[{texto:'oi',audio:'msg-magnata.mp3'}], vozes:[ptVoz]});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.log.criados===1 && a.ctx.ultimo.src==='https://exemplo/web/msg-magnata.mp3', 'usa SRC + msg-magnata.mp3');
  ok(a.log.play===1 && a.log.volume===1 && a.log.loop===false, 'toca uma vez, volume 1, sem loop');
  ok(a.els.msgTxt.textContent==='oi', 'texto por textContent');
  ok(a.els.msg.style.display==='flex' && a.log.listeners===0, 'bloco exibido sem botao/log');
  a.els.msgFechar.onclick();
  ok(a.log.salvos.length===0 && a.els.msg.style.display==='none', 'fechar apenas esconde o bloco, sem localStorage');

  a=montar({linhas:[{texto:'oi',audio:'msg-magnata.mp3'}], vozes:[ptVoz], salvo:'oi'});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.log.criados===1, 'marca antiga so com texto ainda abre e toca');

  a=montar({linhas:[{texto:'oi',audio:'msg-magnata.mp3'}], vozes:[ptVoz], salvo:'oi|audio'});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.log.criados===1, 'marca com audio ainda exibe e toca');

  a=montar({linhas:[{texto:'oi',audio:null}], vozes:[ptVoz], salvo:'oi'});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.log.criados===0 && a.els.msg.style.display==='flex', 'linha sem audio com marca antiga ainda exibe');

  a=montar({linhas:[{texto:'oi',audio:'x.mp3'}], vozes:[ptVoz], rejeita:true});
  await a.ctx.carregarMensagem('u1'); await espera();
  ok(a.els.msgOuvir.style.display==='inline-block', 'play bloqueado mostra botao ouvir');
  ok(a.log.listeners===1, 'arma um unico pointerdown');
  a.ctx.document.ouvintes.pointerdown();
  await espera();
  ok(a.log.play===2, 'pointerdown tenta de novo');
  ok(a.log.removidos===1 && a.log.listeners<=1, 'remove o listener depois de tentar');

  a=montar({linhas:[{texto:'oi',audio:'x.mp3'}], vozes:[enVoz,ptVoz]});
  await a.ctx.carregarMensagem('u1'); await espera();
  a.ctx.ultimo.dispara('error'); await espera();
  ok(a.log.falas.length===1 && a.log.falas[0].rate===1, 'error cai para voz, rate 1');
  ok(a.log.falas[0].voice===ptVoz, 'escolhe voz pt-BR');
  ok(a.els.msgOuvir.style.display==='none', 'fallback nao deixa botao pendurado');

  a=montar({linhas:[{texto:'oi',audio:'x.mp3'}], vozes:[enVoz]});
  await a.ctx.carregarMensagem('u1'); await espera();
  a.ctx.ultimo.dispara('error'); await espera();
  ok(a.log.falas.length===1 && !a.log.falas[0].voice, 'sem pt-BR fala com voz padrao');

  console.log(falhas? 'FALHAS='+falhas : 'FALHAS=0');
  process.exit(falhas?1:0);
})();