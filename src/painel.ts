/** Painel do emulador: faz o papel do app do pagador e mostra as entregas de webhook. */
export const PAINEL_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pix Local</title>
<style>
  :root { --bg:#f6f7f5; --card:#fff; --ink:#18201c; --muted:#5d6a63; --line:#dde3de; --ok:#0f7b5f; --warn:#a15c00; --bad:#b3261e; }
  * { box-sizing:border-box }
  body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; background:var(--bg); color:var(--ink) }
  header { padding:20px 24px; border-bottom:1px solid var(--line); background:var(--card); display:flex; gap:16px; align-items:center; flex-wrap:wrap }
  h1 { font-size:20px; margin:0 }
  h2 { font-size:15px; margin:0 0 12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted) }
  main { display:grid; grid-template-columns:minmax(0,3fr) minmax(0,2fr); gap:20px; padding:20px 24px }
  @media (max-width:900px){ main{ grid-template-columns:minmax(0,1fr) } }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px; margin-bottom:12px }
  .row { display:flex; gap:12px; align-items:flex-start; flex-wrap:wrap }
  .qr { width:120px; height:120px; flex:none; border:1px solid var(--line); border-radius:6px }
  .meta { flex:1; min-width:200px }
  code { font:12px ui-monospace,Menlo,Consolas,monospace; word-break:break-all }
  .tag { display:inline-block; padding:1px 8px; border-radius:99px; font-size:12px; font-weight:600; background:#eef1ef }
  .ATIVA { color:var(--ok) } .CONCLUIDA { background:#e2f3ec; color:var(--ok) } .REMOVIDA_PELO_USUARIO_RECEBEDOR, .REMOVIDA_PELO_PSP, .falhou { color:var(--bad) }
  .entregue { color:var(--ok) } .pendente { color:var(--warn) }
  button { font:inherit; border:1px solid var(--ink); background:var(--ink); color:#fff; border-radius:6px; padding:6px 12px; cursor:pointer }
  button.sec { background:transparent; color:var(--ink) }
  .muted { color:var(--muted); font-size:13px }
  .vazio { color:var(--muted); padding:24px; text-align:center; border:1px dashed var(--line); border-radius:10px }
  details pre { white-space:pre-wrap; font-size:12px; background:#f2f4f2; padding:8px; border-radius:6px }
</style>
</head>
<body>
<header>
  <h1>Pix Local</h1>
  <span class="tag" id="perfil" title="Banco emulado (PIX_LOCAL_PERFIL)"></span>
  <span class="muted" id="relogio"></span>
  <span style="flex:1"></span>
  <button class="sec" onclick="avancar(3600)">Relógio +1 h</button>
  <button class="sec" onclick="avancar(86400)">Relógio +1 dia</button>
  <button class="sec" onclick="resetar()">Zerar tudo</button>
</header>
<section id="manias" style="padding:0 24px" hidden></section>
<main>
  <section><h2>Cobranças</h2><div id="cobs"></div></section>
  <section><h2>Webhooks enviados</h2><div id="webhooks"></div></section>
</main>
<script>
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const json = (r) => r.ok ? (r.status === 204 ? null : r.json()) : r.json().then((e) => Promise.reject(e));
const post = (url, body) => fetch(url, { method:'POST', headers: body ? { 'content-type':'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).then(json);

async function pagar(txid) {
  try { await post('/_sim/cob/' + encodeURIComponent(txid) + '/pagar'); }
  catch (e) { alert(e.detail || e.title || 'Falha ao pagar'); }
  atualizar();
}
async function avancar(segundos) { await post('/_sim/relogio/avancar', { segundos }); atualizar(); }
async function resetar() { if (confirm('Apagar cobranças, Pix, webhooks e voltar o relógio?')) { await post('/_sim/reset'); atualizar(); } }

function cardCob(c) {
  const podePagar = c.status === 'ATIVA' && !c.expirada;
  return '<div class="card"><div class="row">' +
    '<img class="qr" alt="QR Code da cobrança" src="/_sim/cob/' + encodeURIComponent(c.txid) + '/qrcode.svg?r=' + c.revisao + '">' +
    '<div class="meta">' +
      '<div><strong>R$ ' + esc(c.valor.original) + '</strong> <span class="tag ' + esc(c.status) + '">' + esc(c.status) + '</span>' +
      (c.expirada ? ' <span class="tag falhou">EXPIRADA</span>' : '') + '</div>' +
      '<div class="muted">txid <code>' + esc(c.txid) + '</code> · revisão ' + c.revisao + ' · chave ' + esc(c.chave) + '</div>' +
      (c.solicitacaoPagador ? '<div class="muted">' + esc(c.solicitacaoPagador) + '</div>' : '') +
      (c.pix ? c.pix.map((p) => '<div class="muted">Pago: <code>' + esc(p.endToEndId) + '</code>' +
        (p.devolucoes ? ' · devoluções: ' + p.devolucoes.map((d) => esc(d.valor) + ' ' + esc(d.status)).join(', ') : '') + '</div>').join('') : '') +
      '<details><summary class="muted">Pix Copia e Cola</summary><pre>' + esc(c.pixCopiaECola) + '</pre></details>' +
      (podePagar ? '<button onclick="pagar(' + esc(JSON.stringify(c.txid)) + ')">Pagar como cliente</button>' : '') +
    '</div></div></div>';
}

function cardEntrega(e) {
  const ultima = e.tentativas[e.tentativas.length - 1];
  return '<div class="card"><div><span class="tag ' + e.status + '">' + e.status + '</span> ' +
    '<code>POST ' + esc(e.url) + '</code></div>' +
    '<div class="muted">' + e.tentativas.length + ' tentativa(s)' + (ultima && ultima.erro ? ' · último erro: ' + esc(ultima.erro) : '') + '</div>' +
    '<details><summary class="muted">Corpo enviado</summary><pre>' + esc(JSON.stringify(e.corpo, null, 2)) + '</pre></details></div>';
}

async function atualizar() {
  const [cobs, entregas, relogio] = await Promise.all([fetch('/_sim/cobs').then(json), fetch('/_sim/webhooks').then(json), fetch('/_sim/relogio').then(json)]);
  document.getElementById('relogio').textContent = 'Relógio: ' + new Date(relogio.agora).toLocaleString('pt-BR') +
    (relogio.deslocamentoSegundos ? ' (adiantado ' + Math.round(relogio.deslocamentoSegundos / 3600) + ' h)' : '');
  document.getElementById('cobs').innerHTML = cobs.length ? cobs.map(cardCob).join('') :
    '<div class="vazio">Nenhuma cobrança ainda. Crie uma com <code>PUT ' + esc(prefixo) + '/cob/{txid}</code> ou <code>POST ' + esc(prefixo) + '/cob</code>.</div>';
  document.getElementById('webhooks').innerHTML = entregas.length ? entregas.map(cardEntrega).join('') :
    '<div class="vazio">Nenhum webhook enviado. Cadastre um com <code>PUT ' + esc(prefixo) + '/webhook/{chave}</code>.</div>';
}
let prefixo = '';
fetch('/_sim/perfil').then(json).then((p) => {
  prefixo = p.prefixo;
  document.getElementById('perfil').textContent = 'Perfil: ' + p.nome;
  if (p.manias.length) {
    const el = document.getElementById('manias');
    el.hidden = false;
    el.innerHTML = '<details class="card" style="margin-top:16px"><summary><strong>Como este banco difere da spec</strong> <span class="muted">(' + p.manias.length + ' diferenças documentadas)</span></summary><ul>' +
      p.manias.map((m) => '<li><strong>' + esc(m.aspecto) + ':</strong> ' + esc(m.descricao) + ' <a href="' + esc(m.fonte) + '" target="_blank" rel="noopener">fonte</a></li>').join('') + '</ul></details>';
  }
  atualizar();
});
setInterval(atualizar, 2000);
</script>
</body>
</html>`;
