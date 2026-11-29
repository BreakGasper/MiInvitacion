/* Panel › Cuentas: gastos entre varias personas, quién le debe a quién y el efectivo que se va sacando.
   /cuentas/personas/{id}  { nombre, creado }
   /cuentas/gastos/{id}    { concepto, monto, pago: personaId | 'efectivo', entre?: [personaId…] (vacío = todos), creado }
   /cuentas/efectivo/{id}  { monto, nota?, creado }   → dinero en efectivo que se fue sacando */
import {
  ref, onValue, set, update, remove, push,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export function iniciarCuentas({ db, esc, toast }) {
  const $ = (s, r = document) => r.querySelector(s);
  const st = { personas: {}, gastos: {}, efectivo: {}, sub: 'gastos', pago: '' };

  onValue(ref(db, 'cuentas'), (snap) => {
    const v = snap.val() || {};
    st.personas = v.personas || {};
    st.gastos = v.gastos || {};
    st.efectivo = v.efectivo || {};
    pintar();
  });

  const peso = (n) => (Number(n) || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  // Acepta "1500", "1,500.50", "1.500,50", "$ 200"
  const num = (s) => {
    let t = String(s ?? '').replace(/[^\d.,-]/g, '');
    if (t.includes('.') && t.includes(',')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (t.includes(',')) t = /,\d{1,2}$/.test(t) ? t.replace(',', '.') : t.replace(/,/g, '');
    return r2(parseFloat(t)) || 0;
  };
  const fechaTxt = (t) => (t ? new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '');
  const personas = () => Object.entries(st.personas).sort(([, a], [, b]) => (a.creado || 0) - (b.creado || 0));
  const nombre = (id) => (id === 'efectivo' ? 'Efectivo' : st.personas[id]?.nombre || '(quitado)');
  const gastos = () => Object.entries(st.gastos).sort(([, a], [, b]) => (b.creado || 0) - (a.creado || 0)); // el más nuevo arriba
  const efectivoSacado = () => r2(Object.values(st.efectivo).reduce((a, e) => a + (e.monto || 0), 0));
  const gastadoEfectivo = () => r2(Object.values(st.gastos).filter((g) => g.pago === 'efectivo').reduce((a, g) => a + (g.monto || 0), 0));

  // Cuánto pagó cada quien, cuánto le toca y cuánto le deben (+) o debe (−). El efectivo común no entra: ya es de todos.
  function balances() {
    const ps = personas();
    const b = Object.fromEntries(ps.map(([id, p]) => [id, { id, nombre: p.nombre, pago: 0, toca: 0 }]));
    Object.values(st.gastos).forEach((g) => {
      if (g.pago === 'efectivo' || !b[g.pago]) return;
      b[g.pago].pago += g.monto || 0;
      const entre = (g.entre || []).filter((id) => b[id]);
      const part = entre.length ? entre : ps.map(([id]) => id);
      part.forEach((id) => { b[id].toca += (g.monto || 0) / part.length; });
    });
    return Object.values(b).map((x) => ({ ...x, pago: r2(x.pago), toca: r2(x.toca), saldo: r2(x.pago - x.toca) }));
  }
  // Quién le paga a quién (el menor número de pagos)
  function liquidar(bs) {
    const deb = bs.filter((x) => x.saldo < -0.009).map((x) => ({ ...x, m: -x.saldo })).sort((a, b) => b.m - a.m);
    const acr = bs.filter((x) => x.saldo > 0.009).map((x) => ({ ...x, m: x.saldo })).sort((a, b) => b.m - a.m);
    const pagos = [];
    let i = 0; let j = 0;
    while (i < deb.length && j < acr.length) {
      const m = r2(Math.min(deb[i].m, acr[j].m));
      if (m > 0) pagos.push({ de: deb[i].nombre, a: acr[j].nombre, m });
      deb[i].m = r2(deb[i].m - m); acr[j].m = r2(acr[j].m - m);
      if (deb[i].m <= 0.009) i++;
      if (acr[j].m <= 0.009) j++;
    }
    return pagos;
  }

  const opcionesPago = (sel) => `${personas().map(([id, p]) => `<option value="${esc(id)}" ${sel === id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}<option value="efectivo" ${sel === 'efectivo' ? 'selected' : ''}>💵 Efectivo</option>`;

  /* ---------------- pintar ---------------- */
  function pintar() {
    const total = r2(Object.values(st.gastos).reduce((a, g) => a + (g.monto || 0), 0));
    const np = personas().length;
    const sacado = efectivoSacado();
    const dispo = r2(sacado - gastadoEfectivo());
    $('#cu-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${esc(peso(total))}</div><div class="dato-t">Total gastado</div></div>
      <div class="dato"><div class="dato-n">${esc(peso(np ? total / np : 0))}</div><div class="dato-t">Por persona${np ? ` (${np})` : ''}</div></div>
      <div class="dato ${dispo < 0 ? 'no' : 'si'}"><div class="dato-n">${esc(peso(dispo))}</div><div class="dato-t">Efectivo disponible</div></div>
      <div class="dato"><div class="dato-n">${Object.keys(st.gastos).length}</div><div class="dato-t">Gastos</div></div>`;
    document.querySelectorAll('[data-csub]').forEach((c) => c.classList.toggle('activo', c.dataset.csub === st.sub));
    ['gastos', 'efectivo', 'cuentas'].forEach((s) => { $(`#cu-sub-${s}`).hidden = st.sub !== s; });
    pintarPersonas();
    pintarGastos();
    pintarEfectivo();
    pintarCuentas();
  }

  function pintarPersonas() {
    $('#cu-personas').innerHTML = personas().length
      ? personas().map(([id, p]) => `<span class="cu-chip"><button type="button" class="cu-nom" data-a="renombrar" data-i="${esc(id)}" title="Cambiar nombre">${esc(p.nombre)}</button><button type="button" class="cu-x" data-a="quitar-persona" data-i="${esc(id)}" aria-label="Quitar a ${esc(p.nombre)}"><i class="fa-solid fa-xmark"></i></button></span>`).join('')
      : '<span class="vacio">Agrega a las personas que van a repartir los gastos (ej. Carlos, Monse…).</span>';
    const f = $('#cu-nuevo');
    const actual = f.pago.value || st.pago;
    f.pago.innerHTML = opcionesPago(actual);
    if (actual) f.pago.value = actual;
  }

  function pintarGastos() {
    const lista = gastos();
    $('#cu-lista').innerHTML = lista.length ? `<ul class="cu-items">${lista.map(([id, g]) => `
      <li class="cu-item">
        <button type="button" class="cu-fila" data-a="editar" data-i="${esc(id)}" title="Editar">
          <span class="cu-concepto">${esc(g.concepto)}</span>
          <span class="cu-quien ${g.pago === 'efectivo' ? 'ef' : ''}">${g.pago === 'efectivo' ? '💵 ' : ''}${esc(nombre(g.pago))}${g.entre?.length ? ` · entre ${g.entre.filter((x) => st.personas[x]).length}` : ''} · ${esc(fechaTxt(g.creado))}</span>
        </button>
        <span class="cu-monto">${esc(peso(g.monto))}</span>
      </li>`).join('')}</ul>`
      : '<p class="vacio">Todavía no hay gastos. Escribe el primero arriba (o usa “Pegar lista” para meter varios de golpe).</p>';
  }

  function pintarEfectivo() {
    const sacado = efectivoSacado(); const gast = gastadoEfectivo(); const dispo = r2(sacado - gast);
    $('#cu-ef-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${esc(peso(sacado))}</div><div class="dato-t">Efectivo sacado</div></div>
      <div class="dato pend"><div class="dato-n">${esc(peso(gast))}</div><div class="dato-t">Gastado en efectivo</div></div>
      <div class="dato ${dispo < 0 ? 'no' : 'si'}"><div class="dato-n">${esc(peso(dispo))}</div><div class="dato-t">Disponible</div></div>`;
    const pct = sacado > 0 ? Math.min(100, Math.round((gast / sacado) * 100)) : 0;
    $('#cu-ef-barra').style.width = `${pct}%`;
    $('#cu-ef-barra-t').textContent = sacado > 0 ? `Llevas gastado el ${pct}% del efectivo (${peso(gast)} de ${peso(sacado)}).` : 'Anota el efectivo que saques para ir viendo cuánto queda.';
    $('#cu-ef-barra').parentElement.classList.toggle('rojo', dispo < 0);
    // Movimientos con saldo corrido (entradas de efectivo y gastos pagados en efectivo)
    const mov = [
      ...Object.entries(st.efectivo).map(([id, e]) => ({ id, tipo: 'in', m: e.monto || 0, t: e.nota || 'Efectivo sacado', creado: e.creado || 0 })),
      ...Object.entries(st.gastos).filter(([, g]) => g.pago === 'efectivo').map(([id, g]) => ({ id, tipo: 'out', m: g.monto || 0, t: g.concepto, creado: g.creado || 0 })),
    ].sort((a, b) => a.creado - b.creado);
    let saldo = 0;
    mov.forEach((x) => { saldo = r2(saldo + (x.tipo === 'in' ? x.m : -x.m)); x.saldo = saldo; });
    $('#cu-ef-lista').innerHTML = mov.length ? `<ul class="cu-items">${mov.reverse().map((x) => `
      <li class="cu-item">
        <button type="button" class="cu-fila" data-a="${x.tipo === 'in' ? 'editar-ef' : 'editar'}" data-i="${esc(x.id)}">
          <span class="cu-concepto">${x.tipo === 'in' ? '⬆️' : '⬇️'} ${esc(x.t)}</span>
          <span class="cu-quien">${esc(fechaTxt(x.creado))} · saldo ${esc(peso(x.saldo))}</span>
        </button>
        <span class="cu-monto ${x.tipo === 'in' ? 'mas' : 'menos'}">${x.tipo === 'in' ? '+' : '−'}${esc(peso(x.m))}</span>
      </li>`).join('')}</ul>`
      : '<p class="vacio">Aún no hay movimientos. Cada vez que saques efectivo, anótalo arriba.</p>';
  }

  function pintarCuentas() {
    const bs = balances();
    if (!bs.length) { $('#cu-cuentas').innerHTML = '<p class="vacio">Agrega a las personas en la pestaña Gastos para ver las cuentas.</p>'; return; }
    const pagos = liquidar(bs);
    $('#cu-cuentas').innerHTML = `
      <div class="tabla-scroll"><table class="tabla cu-tabla">
        <thead><tr><th>Persona</th><th class="der">Pagó</th><th class="der">Le toca</th><th class="der">Saldo</th></tr></thead>
        <tbody>${bs.map((x) => `<tr><td>${esc(x.nombre)}</td><td class="der">${esc(peso(x.pago))}</td><td class="der">${esc(peso(x.toca))}</td><td class="der ${x.saldo > 0.009 ? 'mas' : x.saldo < -0.009 ? 'menos' : ''}">${x.saldo > 0.009 ? '+' : ''}${esc(peso(x.saldo))}</td></tr>`).join('')}</tbody>
      </table></div>
      <h3 class="cu-sub-t">¿Quién le paga a quién?</h3>
      ${pagos.length ? `<ul class="cu-pagos">${pagos.map((p) => `<li><b>${esc(p.de)}</b> <i class="fa-solid fa-arrow-right"></i> <b>${esc(p.a)}</b> <span class="cu-monto">${esc(peso(p.m))}</span></li>`).join('')}</ul>`
    : '<p class="vacio">Todo parejo: nadie le debe a nadie. 🎉</p>'}
      <p class="ayuda">Saldo en verde = le deben; en rojo = debe. Los gastos pagados con “Efectivo” no cuentan aquí porque ya salieron del dinero de todos.</p>`;
  }

  const guardar = async (fn, ok) => {
    try { await fn(); if (ok) toast(ok); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  };

  /* ---------------- diálogos ---------------- */
  const crearDlg = (id, html) => {
    const d = document.createElement('dialog');
    d.id = id; d.innerHTML = html; document.body.appendChild(d);
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.querySelector('[data-d="cancelar"]')?.addEventListener('click', () => d.close());
    return d;
  };
  const btns = (quitar) => `<div class="dlg-botones">${quitar ? '<button type="button" class="b b-sec b-peligro" data-d="quitar"><i class="fa-solid fa-trash"></i> Quitar</button>' : ''}<button type="button" class="b b-sec" data-d="cancelar">Cancelar</button><button type="submit" class="b b-pri">Guardar</button></div>`;

  // editar gasto
  const dG = crearDlg('dlg-cuenta', `<form><h2>Editar gasto</h2>
    <label>Concepto <input name="concepto" maxlength="80" required autocomplete="off"></label>
    <label>Monto <input name="monto" inputmode="decimal" required autocomplete="off"></label>
    <label>Quién lo pagó <select name="pago"></select></label>
    <fieldset class="cu-entre"><legend>Se divide entre</legend><div id="cu-entre"></div></fieldset>${btns(true)}</form>`);
  const fG = dG.querySelector('form'); let idG = null;
  const abrirGasto = (id) => {
    const g = st.gastos[id]; if (!g) return;
    idG = id;
    fG.concepto.value = g.concepto || ''; fG.monto.value = g.monto ?? '';
    fG.pago.innerHTML = opcionesPago(g.pago);
    const sel = new Set((g.entre || []).length ? g.entre : personas().map(([pid]) => pid));
    $('#cu-entre').innerHTML = personas().map(([pid, p]) => `<label class="cu-ck"><input type="checkbox" value="${esc(pid)}" ${sel.has(pid) ? 'checked' : ''}> ${esc(p.nombre)}</label>`).join('');
    dG.showModal(); document.activeElement?.blur?.();
  };
  dG.querySelector('[data-d="quitar"]').addEventListener('click', () => {
    if (idG && confirm(`¿Quitar "${st.gastos[idG]?.concepto}"?`)) { dG.close(); guardar(() => remove(ref(db, `cuentas/gastos/${idG}`)), 'Gasto quitado'); }
  });
  fG.addEventListener('submit', (e) => {
    e.preventDefault();
    const monto = num(fG.monto.value); const concepto = fG.concepto.value.trim();
    if (!idG || !concepto || monto <= 0) { toast('Pon un concepto y un monto'); return; }
    const marcados = [...dG.querySelectorAll('#cu-entre input:checked')].map((c) => c.value);
    const todos = marcados.length === personas().length;
    if (!marcados.length && personas().length) { toast('Elige al menos a una persona'); return; }
    const id = idG; dG.close();
    guardar(() => update(ref(db, `cuentas/gastos/${id}`), { concepto: concepto.slice(0, 80), monto, pago: fG.pago.value, entre: todos ? null : marcados }), 'Guardado');
  });

  // editar efectivo
  const dE = crearDlg('dlg-cu-ef', `<form><h2>Efectivo sacado</h2>
    <label>Monto <input name="monto" inputmode="decimal" required autocomplete="off"></label>
    <label>Nota <input name="nota" maxlength="80" autocomplete="off" placeholder="Retiro del cajero, etc."></label>${btns(true)}</form>`);
  const fE = dE.querySelector('form'); let idE = null;
  const abrirEf = (id) => { const e = st.efectivo[id]; if (!e) return; idE = id; fE.monto.value = e.monto ?? ''; fE.nota.value = e.nota || ''; dE.showModal(); document.activeElement?.blur?.(); };
  dE.querySelector('[data-d="quitar"]').addEventListener('click', () => {
    if (idE && confirm('¿Quitar este movimiento de efectivo?')) { dE.close(); guardar(() => remove(ref(db, `cuentas/efectivo/${idE}`)), 'Quitado'); }
  });
  fE.addEventListener('submit', (e) => {
    e.preventDefault();
    const monto = num(fE.monto.value);
    if (!idE || monto <= 0) { toast('Pon el monto'); return; }
    const id = idE; dE.close();
    guardar(() => update(ref(db, `cuentas/efectivo/${id}`), { monto, nota: fE.nota.value.trim().slice(0, 80) || null }), 'Guardado');
  });

  // pegar lista de gastos (uno por renglón: "Cerveza 1500")
  const dL = crearDlg('dlg-cu-lista', `<form><h2>Pegar lista de gastos</h2>
    <p class="ayuda">Un gasto por renglón, con el monto al final. Ej.: <i>Cerveza 1500</i>, <i>Hielo - 200</i>, <i>Pastel: 1,350.50</i></p>
    <label>Quién los pagó <select name="pago"></select></label>
    <label>Lista <textarea name="texto" rows="7" placeholder="Cerveza 1500&#10;Hielo 200&#10;Pastel 1350"></textarea></label>
    <p class="ayuda" id="cu-lista-vista"></p>
    <div class="dlg-botones"><button type="button" class="b b-sec" data-d="cancelar">Cancelar</button><button type="submit" class="b b-pri">Agregar todos</button></div></form>`);
  const fL = dL.querySelector('form');
  const leerLista = (t) => {
    const ok = []; let mal = 0;
    String(t).split('\n').map((l) => l.trim()).filter(Boolean).forEach((l) => {
      const m = /^(.*?)[\s:–—=-]*\$?\s*(\d[\d.,]*)\s*$/.exec(l);
      const monto = m ? num(m[2]) : 0;
      if (m && m[1].trim() && monto > 0) ok.push({ concepto: m[1].trim().replace(/[\s:–—=-]+$/, '').slice(0, 80), monto }); else mal++;
    });
    return { ok, mal };
  };
  fL.texto.addEventListener('input', () => {
    const { ok, mal } = leerLista(fL.texto.value);
    $('#cu-lista-vista').textContent = fL.texto.value.trim() ? `${ok.length} gastos por ${peso(ok.reduce((a, x) => a + x.monto, 0))}${mal ? ` · ${mal} renglón(es) sin monto se saltan` : ''}` : '';
  });
  fL.addEventListener('submit', (e) => {
    e.preventDefault();
    const { ok } = leerLista(fL.texto.value);
    if (!ok.length) { toast('No encontré gastos con monto'); return; }
    const t0 = Date.now(); const lote = {};
    ok.forEach((g, n) => { lote[push(ref(db, 'cuentas/gastos')).key] = { ...g, pago: fL.pago.value, creado: t0 + n }; });
    st.pago = fL.pago.value; dL.close(); fL.texto.value = '';
    guardar(() => update(ref(db, 'cuentas/gastos'), lote), `${ok.length} gastos agregados`);
  });
  $('#cu-pegar').addEventListener('click', () => { fL.pago.innerHTML = opcionesPago($('#cu-nuevo').pago.value); $('#cu-lista-vista').textContent = ''; dL.showModal(); });

  /* ---------------- eventos ---------------- */
  $('#cu-sub').addEventListener('click', (e) => {
    const b = e.target.closest('[data-csub]'); if (!b) return;
    st.sub = b.dataset.csub; pintar();
  });

  $('#cu-nueva-persona').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget; const n = f.nombre.value.trim();
    if (!n) return;
    if (personas().some(([, p]) => p.nombre.toLowerCase() === n.toLowerCase())) { toast('Ya está en la lista'); return; }
    guardar(async () => { await set(push(ref(db, 'cuentas/personas')), { nombre: n.slice(0, 30), creado: Date.now() }); f.reset(); f.nombre.focus(); });
  });
  $('#cu-personas').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const id = b.dataset.i; const p = st.personas[id]; if (!p) return;
    if (b.dataset.a === 'renombrar') {
      const n = prompt('Nombre:', p.nombre);
      if (n && n.trim()) guardar(() => update(ref(db, `cuentas/personas/${id}`), { nombre: n.trim().slice(0, 30) }));
    } else if (Object.values(st.gastos).some((g) => g.pago === id)) {
      toast(`${p.nombre} tiene gastos pagados: cámbialos a otra persona antes de quitarlo`);
    } else if (confirm(`¿Quitar a ${p.nombre}?`)) {
      guardar(() => remove(ref(db, `cuentas/personas/${id}`)));
    }
  });

  // Captura rápida: concepto + monto + quién pagó. Enter agrega y deja el cursor listo para el siguiente.
  $('#cu-nuevo').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const concepto = f.concepto.value.trim(); const monto = num(f.monto.value);
    if (!concepto || monto <= 0) { toast('Pon el concepto y el monto'); return; }
    if (!f.pago.value) { toast('Primero agrega a las personas'); return; }
    st.pago = f.pago.value;
    const queda = r2(efectivoSacado() - gastadoEfectivo() - monto);
    guardar(async () => {
      await set(push(ref(db, 'cuentas/gastos')), { concepto: concepto.slice(0, 80), monto, pago: f.pago.value, creado: Date.now() });
    }, f.pago.value === 'efectivo' ? (queda < 0 ? `Ojo: te pasaste ${peso(-queda)} del efectivo` : `Rebajado. Quedan ${peso(queda)}`) : '');
    f.concepto.value = ''; f.monto.value = ''; f.concepto.focus();
  });
  $('#cu-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-a="editar"]'); if (b) abrirGasto(b.dataset.i); });

  $('#cu-ef-nuevo').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget; const monto = num(f.monto.value);
    if (monto <= 0) { toast('Pon el monto'); return; }
    const dato = { monto, creado: Date.now() }; const nota = f.nota.value.trim();
    if (nota) dato.nota = nota.slice(0, 80);
    guardar(() => set(push(ref(db, 'cuentas/efectivo')), dato));
    f.reset(); f.monto.focus();
  });
  // Gasto pagado con el efectivo: se rebaja solo del disponible
  $('#cu-ef-gasto').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const concepto = f.concepto.value.trim(); const monto = num(f.monto.value);
    if (!concepto || monto <= 0) { toast('Pon el concepto y el monto'); return; }
    const queda = r2(efectivoSacado() - gastadoEfectivo() - monto);
    guardar(() => set(push(ref(db, 'cuentas/gastos')), { concepto: concepto.slice(0, 80), monto, pago: 'efectivo', creado: Date.now() }),
      queda < 0 ? `Ojo: te pasaste ${peso(-queda)} del efectivo` : `Rebajado. Quedan ${peso(queda)}`);
    f.reset(); f.concepto.focus();
  });
  $('#cu-ef-lista').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    if (b.dataset.a === 'editar-ef') abrirEf(b.dataset.i); else abrirGasto(b.dataset.i);
  });

  $('#cu-compartir').addEventListener('click', async () => {
    const bs = balances(); const pagos = liquidar(bs);
    const total = r2(Object.values(st.gastos).reduce((a, g) => a + (g.monto || 0), 0));
    const lineas = gastos().reverse().map(([, g]) => `• ${g.concepto}: ${peso(g.monto)} (${nombre(g.pago)})`);
    const txt = `Cuentas de la boda\n\n${lineas.join('\n')}\n\nTotal: ${peso(total)}\n\n${pagos.length ? `Pagos pendientes:\n${pagos.map((p) => `${p.de} → ${p.a}: ${peso(p.m)}`).join('\n')}` : 'Todo parejo.'}\n\nEfectivo disponible: ${peso(efectivoSacado() - gastadoEfectivo())}`;
    if (!lineas.length) { toast('Todavía no hay gastos'); return; }
    if (navigator.share) { try { await navigator.share({ text: txt }); return; } catch { /* cancelado */ } }
    try { await navigator.clipboard.writeText(txt); toast('Cuentas copiadas: pégalas en WhatsApp'); } catch { window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener'); }
  });
}
