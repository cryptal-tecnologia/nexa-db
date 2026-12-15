#!/usr/bin/env node
'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');

(function carregaEnv() {
  let txt = '';
  try { txt = readFileSync(path.join(__dirname, '.env'), 'utf8'); } catch { return; }
  for (const linha of txt.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const v = m[2].trim().replace(/^["'](.*)["']$/, '$1');
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
})();

const { Client } = require('pg');

const PORTA = Number(process.env.PGPORT || 6543);
const LOTE = 10;
const INTERVALO_MS = 60000;
const TENTATIVAS_POR_ENVIO = 2;
const MAX_TENTATIVAS = 5;

const PG = {
  host: process.env.PGHOST,
  port: PORTA,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 20000,
  query_timeout: 20000
};

const RESEND_KEY = process.env.RESEND_API_KEY || '';
const ALERT_TO = process.env.ALERT_TO || '';
const ALERT_FROM = process.env.ALERT_FROM || 'onboarding@resend.dev';

function morre(m) { console.error('[fatal] ' + m); process.exit(1); }
for (const c of ['PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) if (!process.env[c]) morre(c + ' ausente no .env');
if (!RESEND_KEY) morre('RESEND_API_KEY ausente no .env');
if (!ALERT_TO) morre('ALERT_TO ausente no .env');

async function comCliente(fn) {
  const c = new Client(PG);
  await c.connect();
  try { return await fn(c); } finally { try { await c.end(); } catch {} }
}

async function claim(c) {
  const r = await c.query('select q.runid, q.job_name, q.return_message, q.started_at, a.notify_attempts + 1 as notify_attempts from public.claim_cron_alerts_022($1) q join public.cron_failure_alerts_021 a on a.runid = q.runid', [LOTE]);
  return r.rows;
}

async function ack(c, runid) {
  await c.query('select public.ack_cron_alert_022($1)', [runid]);
}

function corpoEmail(a) {
  return {
    from: ALERT_FROM,
    to: [ALERT_TO],
    subject: '[CRON FALHOU] ' + a.job_name + ' (runid ' + a.runid + ')',
    text: [
      'Falha de cron detectada no nexa-db.',
      '',
      'job_name: ' + a.job_name,
      'runid: ' + a.runid,
      'started_at: ' + new Date(a.started_at).toISOString(),
      'tentativa: ' + a.notify_attempts + ' de ' + MAX_TENTATIVAS,
      '',
      'return_message:',
      String(a.return_message || '(vazio)').slice(0, 4000),
      '',
      'detectado em: ' + new Date().toISOString()
    ].join('\n')
  };
}

async function enviaEmail(a) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpoEmail(a))
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(r.status + ' ' + txt.slice(0, 250));
  try { return JSON.parse(txt).id || null; } catch { return null; }
}

async function ciclo() {
  return comCliente(async (c) => {
    const lote = await claim(c);
    if (!lote.length) { console.log('[ocioso] nada a notificar'); return 0; }
    console.log('[claim] ' + lote.length + ' alerta(s)');

    let ok = 0, falhou = 0, esgotou = 0;
    for (const a of lote) {
      let ultimo = null;
      for (let t = 1; t <= TENTATIVAS_POR_ENVIO; t++) {
        try {
          const id = await enviaEmail(a);
          await ack(c, a.runid);
          console.log('[enviado] runid=' + a.runid + ' job=' + a.job_name + (id ? ' id=' + id : ''));
          ok++;
          ultimo = null;
          break;
        } catch (e) {
          ultimo = e;
          console.log('[erro envio] runid=' + a.runid + ' tentativa ' + t + ': ' + e.message);
          if (t < TENTATIVAS_POR_ENVIO) await new Promise(r => setTimeout(r, 2000 * t));
        }
      }
      if (ultimo) {
        const resta = MAX_TENTATIVAS - a.notify_attempts;
        if (resta <= 0) {
          try { await c.query('select public.dead_cron_alert_022($1)', [a.runid]); } catch (e2) { console.log('[erro dead] ' + e2.message); }
          esgotou++;
          console.log('[esgotado] runid=' + a.runid + ' descartado apos ' + MAX_TENTATIVAS + ' tentativas');
        } else {
          falhou++;
          console.log('[adiado] runid=' + a.runid + ' volta em outro ciclo; restam ~' + resta + ' tentativa(s)');
        }
      }
    }
    console.log('[ciclo] enviados=' + ok + ' adiados=' + falhou + ' esgotados=' + esgotou);
    return ok;
  });
}

(async () => {
  const umaVez = process.argv.includes('--once');
  if (umaVez) { await ciclo(); return; }
  let rodando = true;
  process.on('SIGINT', () => { console.log('[sinal] encerra apos o ciclo'); rodando = false; });
  while (rodando) {
    try { await ciclo(); } catch (e) { console.log('[erro ciclo] ' + e.message); }
    if (!rodando) break;
    await new Promise(r => setTimeout(r, INTERVALO_MS));
  }
})();

