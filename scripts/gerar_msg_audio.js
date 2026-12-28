// Gera o mp3 da mensagem com a API de voz da Venice.
// Uso: node scripts/gerar_msg_audio.js  (VENICE_API_KEY no ambiente ou em .env)
// Voz: padrao do modelo (mesma gravacao aprovada). Valida tamanho e header.
const fs = require('fs');
const path = require('path');
const https = require('https');

const MIN_BYTES = 100000;
const MAX_TENTATIVAS = 4;

function chave() {
  if (process.env.VENICE_API_KEY && process.env.VENICE_API_KEY.trim()) {
    return process.env.VENICE_API_KEY.trim();
  }
  const env = path.join(__dirname, '..', '.env');
  if (fs.existsSync(env)) {
    for (const linha of fs.readFileSync(env, 'utf8').split(/\r?\n/)) {
      const m = linha.match(/^\s*VENICE_API_KEY\s*=\s*(.*)$/);
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, '');
        if (v) return v;
      }
    }
  }
  return '';
}

const destino = path.join(__dirname, '..', 'web', 'msg-magnata.mp3');
const input = 'Bem-vindo ao jogo, magnata. A máquina opera, você decide. O melhor da tecnologia, 24 horas ao seu favor.';
const corpo = JSON.stringify({
  model: 'tts-elevenlabs-turbo-v2-5',
  speed: 1.15,
  response_format: 'mp3',
  input
});

const apiKey = chave();
if (!apiKey) {
  console.error('ERRO: VENICE_API_KEY ausente no ambiente e no .env.');
  process.exit(1);
}

function pareceMp3(buf) {
  if (buf.length < 4) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  return buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0;
}

function baixar() {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.venice.ai',
      path: '/api/v1/audio/speech',
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(corpo),
        'Accept': 'audio/mpeg'
      }
    }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(partes);
        if (res.statusCode !== 200) {
          return reject(new Error('status ' + res.statusCode + ' da Venice. Corpo: ' + buf.toString('utf8').slice(0, 400)));
        }
        resolve(buf);
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout de 60s')));
    req.write(corpo);
    req.end();
  });
}

(async () => {
  let ultima = null;
  for (let t = 1; t <= MAX_TENTATIVAS; t++) {
    let buf;
    try {
      buf = await baixar();
    } catch (e) {
      ultima = e.message;
      console.error('tentativa ' + t + ': ' + e.message);
      continue;
    }
    if (!pareceMp3(buf)) {
      ultima = 'resposta nao e mp3: ' + buf.toString('utf8').slice(0, 200);
      console.error('tentativa ' + t + ': ' + ultima);
      continue;
    }
    if (buf.length <= MIN_BYTES) {
      ultima = 'arquivo curto (' + buf.length + ' bytes, minimo ' + MIN_BYTES + ')';
      console.error('tentativa ' + t + ': ' + ultima);
      continue;
    }
    const tmp = destino + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, destino);
    console.log('OK: ' + destino + ' (' + buf.length + ' bytes)');
    return;
  }
  console.error('ERRO: sem mp3 valido apos ' + MAX_TENTATIVAS + ' tentativas. Ultimo: ' + ultima);
  process.exit(1);
})();