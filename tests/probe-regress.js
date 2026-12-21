require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const acao=process.argv[2]||'aplica';
const sql = acao==='reverte'
  ? "revoke update on withdrawals from authenticated"
  : "grant update on withdrawals to authenticated";
// fotografia da ACL de public.withdrawals: quem recebe, qual privilegio e se repassa adiante
const ler=async c=>{
  const r=await c.query(
    "select case when a.grantee = 0::oid then 'PUBLIC' else a.grantee::regrole::text end as quem, "+
    "a.privilege_type as priv, coalesce(a.is_grantable, false) as repasse "+
    "from pg_class t cross join lateral aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) a "+
    "where t.oid = 'public.withdrawals'::regclass");
  const m=new Map();
  for(const x of r.rows) m.set(x.quem+'|'+x.priv+'|'+x.repasse, x);
  return m;
};
const ident=q=>q==='PUBLIC'?'PUBLIC':'"'+q.replace(/"/g,'""')+'"';
const partes=k=>{const [quem,priv,repasse]=k.split('|'); return {quem,priv,repasse:repasse==='true'};};
const igual=(a,b)=>a.size===b.size && [...a.keys()].every(k=>b.has(k));
const temUpdate=m=>[...m.keys()].some(k=>k==='authenticated|UPDATE|false'||k==='authenticated|UPDATE|true');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect();
let antes=null, estado=null, erro=null;
// refaz o estado inicial: devolve o grant que sumiu e revoga o que apareceu
const restaurar=async()=>{
  for(const k of antes.keys()) if(!estado.has(k)){
    const g=partes(k);
    await c.query(`grant ${g.priv} on public.withdrawals to ${ident(g.quem)}`+(g.repasse?' with grant option':''));
    console.log('  restaurado: grant '+g.priv+(g.repasse?' with grant option':'')+' -> '+g.quem);
  }
  for(const k of estado.keys()) if(!antes.has(k)){
    const g=partes(k);
    await c.query(`revoke ${g.priv} on public.withdrawals from ${ident(g.quem)}`);
    console.log('  restaurado: revoke '+g.priv+' <- '+g.quem);
  }
};
try{
  antes=await ler(c);
  console.log('ACL antes: '+(antes.size?[...antes.keys()].join(' ; '):'(sem grants)'));
  await c.query(sql); console.log(acao+': '+sql);
  estado=await ler(c);
  // a acao precisa produzir o efeito pedido antes de qualquer restauracao
  if(temUpdate(estado) !== (acao!=='reverte')){
    erro='acao nao produziu o efeito esperado em authenticated/UPDATE';
    console.error('FALHA', erro);
  } else console.log('OK    efeito conferido: authenticated consegue UPDATE='+(acao!=='reverte'));
}catch(e){
  erro=e.message; console.error('FALHA',e.message);
}finally{
  if(antes){
    try{
      if(!estado) estado=await ler(c);
      if(igual(antes,estado)) console.log('ACL sem alteracao: nada a restaurar');
      else await restaurar();
      estado=await ler(c);
    }catch(e){ console.error('FALHA ao restaurar',e.message); erro=erro||e.message; }
  }
  try{ await c.end(); }catch(_){}
}
if(antes && estado){
  const sobra=[...estado.keys()].filter(k=>!antes.has(k));
  const falta=[...antes.keys()].filter(k=>!estado.has(k));
  console.log((falta.length===0 && sobra.length===0 ? 'OK   ' : 'FALHA')+' ACL de withdrawals identica a de antes ('+estado.size+' grants)');
  if(falta.length) console.log('  falta: '+falta.join(' ; '));
  if(sobra.length) console.log('  sobra: '+sobra.join(' ; '));
  if(falta.length || sobra.length || erro) process.exitCode=1;
}else process.exitCode=1;
})();