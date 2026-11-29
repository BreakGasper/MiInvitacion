/* Panel › Cuentas: gastos entre varias personas, quién le debe a quién y el efectivo que se va sacando.
   /cuentas/personas/{id}  { nombre, creado }
   /cuentas/gastos/{id}    { concepto, monto, pago: efectivoId (de dónde salió el dinero) | personaId | 'efectivo' (viejo), entre?: [personaId…] (vacío = todos), creado }
   /cuentas/efectivo/{id}  { monto, nota?, persona?, creado }   → cada efectivo que se sacó (persona = quién lo sacó); los gastos se pagan de uno de estos */
import {
  ref, onValue, set, update, remove, push,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export function iniciarCuentas({ db, esc, toast }) {
  const $ = (s, r = document) => r.querySelector(s);
  const st = { personas: {}, gastos: {}, efectivo: {}, sub: 'gastos', pago: '', fuente: '' };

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
  const bolsas = () => Object.entries(st.efectivo).sort(([, a], [, b]) => (a.creado || 0) - (b.creado || 0));
  const esEf = (g) => g.pago === 'efectivo' || !!st.efectivo[g.pago]; // gasto pagado con efectivo
  const gastosDe = (bid) => Object.values(st.gastos).filter((g) => g.pago === bid).length;
  const gastadoDe = (bid) => r2(Object.values(st.gastos).filter((g) => g.pago === bid).reduce((a, g) => a + (g.monto || 0), 0));
  const quedaDe = (bid) => r2((st.efectivo[bid]?.monto || 0) - gastadoDe(bid));
  const etqBolsa = (id) => { // nombre corto; si hay dos con la misma nota, se agrega la fecha
    const e = st.efectivo[id]; if (!e) return '';
    const n = e.nota || 'Efectivo';
    return Object.values(st.efectivo).filter((x) => (x.nota || 'Efectivo') === n).length > 1 ? `${n} · ${fechaTxt(e.creado)}` : n;
  };
  const nombre = (id) => (id === 'efectivo' ? 'Efectivo' : st.efectivo[id] ? etqBolsa(id) : st.personas[id]?.nombre || '(quitado)');
  const gastos = () => Object.entries(st.gastos).sort(([, a], [, b]) => (b.creado || 0) - (a.creado || 0)); // el más nuevo arriba
  const efectivoSacado = () => r2(Object.values(st.efectivo).reduce((a, e) => a + (e.monto || 0), 0));
  const gastadoEfectivo = () => r2(Object.values(st.gastos).filter(esEf).reduce((a, g) => a + (g.monto || 0), 0));

  // Cuánto pagó cada quien, cuánto le toca y cuánto le deben (+) o debe (−). El efectivo común no entra: ya es de todos.
  function balances() {
    const ps = personas();
    const b = Object.fromEntries(ps.map(([id, p]) => [id, { id, nombre: p.nombre, pago: 0, toca: 0 }]));
    Object.values(st.gastos).forEach((g) => {
      const quien = st.efectivo[g.pago] ? st.efectivo[g.pago].persona : g.pago; // con efectivo, "pagó" quien lo sacó
      if (g.pago === 'efectivo' || !b[quien]) return;
      b[quien].pago += g.monto || 0;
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

  // De dónde salió el dinero: primero los montos de efectivo que se sacaron (con lo que les queda), luego, si alguien pagó de su bolsillo, las personas
  const opcionesBolsa = (sel) => bolsas().map(([id, e]) => `<option value="${esc(id)}" ${sel === id ? 'selected' : ''}>💵 ${esc(e.nota || 'Efectivo')} · quedan ${esc(peso(quedaDe(id)))}</option>`).join('');
  const opcionesPago = (sel) => `${opcionesBolsa(sel)}${personas().length ? `<optgroup label="Pagó de su bolsillo">${personas().map(([id, p]) => `<option value="${esc(id)}" ${sel === id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}</optgroup>` : ''}${sel === 'efectivo' ? '<option value="efectivo" selected>💵 Efectivo (sin asignar)</option>' : ''}`;
  const pagoPorDefecto = () => {
    if (st.pago && (st.efectivo[st.pago] || st.personas[st.pago])) return st.pago;
    const b = bolsas().find(([id]) => quedaDe(id) > 0) || bolsas()[0];
    return b ? b[0] : (personas()[0]?.[0] || '');
  };

  /* ---------------- pintar ---------------- */
  function pintar() {
    const total = r2(Object.values(st.gastos).reduce((a, g) => a + (g.monto || 0), 0));
    const np = personas().length;
    const sacado = efectivoSacado();
    const dispo = r2(sacado - gastadoEfectivo());
    $('#cu-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${esc(peso(total))}</div><div class="dato-t">Total gastado</div></div>
      <div class="dato"><div class="dato-n">${np ? esc(peso(total / np)) : '—'}</div><div class="dato-t">Por persona${np ? ` (${np})` : ''}</div></div>
      <div class="dato ${dispo < 0 ? 'no' : 'si'}"><div class="dato-n">${esc(peso(dispo))}</div><div class="dato-t">Efectivo disponible</div></div>
      <div class="dato"><div class="dato-n">${Object.keys(st.gastos).length}</div><div class="dato-t">Gastos</div></div>`;
    document.querySelectorAll('[data-csub]').forEach((c) => c.classList.toggle('activo', c.dataset.csub === st.sub));
    ['gastos', 'efectivo', 'cuentas'].forEach((s) => { $(`#cu-sub-${s}`).hidden = st.sub !== s; });
    pintarPersonas();
    pintarGastos();
    pintarEfectivo();
    pintarCuentas();
    if (typeof dF !== 'undefined' && dF.open) pintarFuente();
  }

  function pintarPersonas() {
    $('#cu-personas').innerHTML = personas().length
      ? personas().map(([id, p]) => `<span class="cu-chip"><button type="button" class="cu-nom" data-a="renombrar" data-i="${esc(id)}" title="Cambiar nombre">${esc(p.nombre)}</button><button type="button" class="cu-x" data-a="quitar-persona" data-i="${esc(id)}" aria-label="Quitar a ${esc(p.nombre)}"><i class="fa-solid fa-xmark"></i></button></span>`).join('')
      : '<span class="vacio">Agrega a las personas que van a repartir los gastos (ej. Carlos, Monse…).</span>';
    const f = $('#cu-nuevo');
    const actual = f.pago.value && (st.efectivo[f.pago.value] || st.personas[f.pago.value]) ? f.pago.value : pagoPorDefecto();
    f.pago.innerHTML = opcionesPago(actual);
    if (actual) f.pago.value = actual;
    const g = $('#cu-ef-gasto');
    const bsel = g.bolsa.value && st.efectivo[g.bolsa.value] ? g.bolsa.value : (bolsas().find(([id]) => quedaDe(id) > 0) || bolsas()[0] || [''])[0];
    g.bolsa.innerHTML = bolsas().length ? opcionesBolsa(bsel) : '<option value="">(primero anota el efectivo)</option>';
    if (bsel) g.bolsa.value = bsel;
    const e = $('#cu-ef-nuevo');
    const psel = e.persona.value;
    e.persona.innerHTML = `<option value="">¿Quién lo sacó? (opcional)</option>${personas().map(([id, p]) => `<option value="${esc(id)}">${esc(p.nombre)}</option>`).join('')}`;
    e.persona.value = st.personas[psel] ? psel : '';
  }

  function pintarGastos() {
    const lista = gastos();
    $('#cu-lista').innerHTML = lista.length ? `<ul class="cu-items">${lista.map(([id, g]) => `
      <li class="cu-item">
        <button type="button" class="cu-fila" data-a="editar" data-i="${esc(id)}" title="Editar">
          <span class="cu-concepto">${esc(g.concepto)}</span>
          <span class="cu-quien ${esEf(g) ? 'ef' : ''}">${esEf(g) ? '💵 ' : ''}${esc(nombre(g.pago))}${st.efectivo[g.pago]?.persona && st.personas[st.efectivo[g.pago].persona] ? ` (${esc(st.personas[st.efectivo[g.pago].persona].nombre)})` : ''}${g.entre?.length ? ` · entre ${g.entre.filter((x) => st.personas[x]).length}` : ''} · ${esc(fechaTxt(g.creado))}</span>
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
    $('#cu-ef-bolsas').innerHTML = bolsas().length ? bolsas().map(([id, e]) => {
      const q = quedaDe(id); const gb = gastadoDe(id); const pc = e.monto > 0 ? Math.min(100, Math.round((gb / e.monto) * 100)) : 0;
      return `<button type="button" class="cu-bolsa ${q < 0 ? 'rojo' : ''}" data-a="fuente" data-i="${esc(id)}" title="Ver gastos">
        <span class="cu-bolsa-t"><b>${esc(e.nota || 'Efectivo')}</b> <small>${esc(fechaTxt(e.creado))}${e.persona && st.personas[e.persona] ? ` · lo sacó ${esc(st.personas[e.persona].nombre)}` : ''}</small></span>
        <span class="cu-bolsa-m">${esc(peso(q))} <small>de ${esc(peso(e.monto))} · ${gastosDe(id)} gastos</small></span>
        <span class="barra-prog"><span style="width:${pc}%"></span></span>
      </button>`;
    }).join('') : '<p class="vacio">Anota abajo el efectivo que saques. Cada monto aparece aquí con lo que le va quedando.</p>';
    // Movimientos con saldo corrido (entradas de efectivo y gastos pagados en efectivo)
    const mov = [
      ...Object.entries(st.efectivo).map(([id, e]) => ({ id, tipo: 'in', m: e.monto || 0, t: e.nota || 'Efectivo sacado', creado: e.creado || 0 })),
      ...Object.entries(st.gastos).filter(([, g]) => esEf(g)).map(([id, g]) => ({ id, tipo: 'out', m: g.monto || 0, t: g.concepto, creado: g.creado || 0 })),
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
    const todos = Object.entries(st.gastos);
    const total = r2(todos.reduce((a, [, g]) => a + (g.monto || 0), 0));
    const conEf = r2(todos.filter(([, g]) => esEf(g)).reduce((a, [, g]) => a + (g.monto || 0), 0));
    const sacado = efectivoSacado();
    const np = personas().length;
    const pct = (m) => (total > 0 ? Math.round((m / total) * 100) : 0);

    // Por fuente del dinero: cada efectivo sacado y cada persona que pagó de su bolsillo
    const filas = bolsas().map(([id, e]) => ({ id, n: `💵 ${e.nota || 'Efectivo'}${e.persona && st.personas[e.persona] ? ` (${st.personas[e.persona].nombre})` : ''}`, sacado: e.monto || 0, gastos: todos.filter(([, g]) => g.pago === id), queda: quedaDe(id) }));
    const sinAsignar = todos.filter(([, g]) => g.pago === 'efectivo');
    if (sinAsignar.length) filas.push({ id: 'efectivo', n: '💵 Efectivo (sin asignar)', sacado: null, gastos: sinAsignar, queda: null });
    personas().forEach(([id, p]) => {
      const gs = todos.filter(([, g]) => g.pago === id);
      if (gs.length) filas.push({ id, n: p.nombre, sacado: null, gastos: gs, queda: null });
    });
    const suma = (gs) => r2(gs.reduce((a, [, g]) => a + (g.monto || 0), 0));

    const porMonto = [...todos].sort(([, a], [, b]) => (b.monto || 0) - (a.monto || 0));

    // Cuentas entre personas (solo cuando alguien pagó por el grupo)
    const bs = balances();
    const hayRepartos = bs.some((x) => x.pago > 0);
    const pagos = liquidar(bs);

    $('#cu-cuentas').innerHTML = `
      <div class="resumen cu-tot">
        <div class="dato"><div class="dato-n">${esc(peso(total))}</div><div class="dato-t">Total gastado (${todos.length})</div></div>
        <div class="dato pend"><div class="dato-n">${esc(peso(conEf))}</div><div class="dato-t">Pagado con efectivo</div></div>
        <div class="dato"><div class="dato-n">${esc(peso(r2(total - conEf)))}</div><div class="dato-t">Pagado de su bolsillo</div></div>
        <div class="dato ${sacado - conEf < 0 ? 'no' : 'si'}"><div class="dato-n">${esc(peso(r2(sacado - conEf)))}</div><div class="dato-t">Efectivo disponible (de ${esc(peso(sacado))})</div></div>
        ${np ? `<div class="dato"><div class="dato-n">${esc(peso(total / np))}</div><div class="dato-t">Por persona (${np})</div></div>` : ''}
      </div>

      <h3 class="cu-sub-t">Por fuente del dinero</h3>
      <p class="ayuda">Toca una fila para ver y editar sus gastos.</p>
      ${filas.length ? `<div class="tabla-scroll"><table class="tabla cu-tabla">
        <thead><tr><th>Fuente</th><th class="der">Gastos</th><th class="der">Gastado</th><th class="der">Queda</th></tr></thead>
        <tbody>${filas.map((f) => `<tr class="cu-fuente" data-fuente="${esc(f.id)}" tabindex="0"><td>${esc(f.n)} <i class="fa-solid fa-chevron-right cu-ver"></i></td><td class="der">${f.gastos.length}</td><td class="der">${esc(peso(suma(f.gastos)))}</td><td class="der ${f.queda !== null && f.queda < 0 ? 'menos' : ''}">${f.queda === null ? '—' : esc(peso(f.queda))}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td><b>Total</b></td><td class="der"><b>${todos.length}</b></td><td class="der"><b>${esc(peso(total))}</b></td><td class="der"><b>${esc(peso(r2(sacado - conEf)))}</b></td></tr></tfoot>
      </table></div>` : '<p class="vacio">Todavía no hay gastos ni efectivo.</p>'}

      <h3 class="cu-sub-t">Resumen de gastos (de mayor a menor)</h3>
      ${porMonto.length ? `<ul class="cu-res">${porMonto.map(([, g]) => `<li><span class="cu-res-t"><span class="cu-concepto">${esc(g.concepto)}</span><small>${esc(nombre(g.pago))}</small></span><span class="cu-monto">${esc(peso(g.monto))} <small>${pct(g.monto)}%</small></span><span class="barra-prog"><span style="width:${pct(g.monto)}%"></span></span></li>`).join('')}</ul>` : '<p class="vacio">Sin gastos todavía.</p>'}

      ${np && hayRepartos ? `
      <h3 class="cu-sub-t">Cuentas entre personas</h3>
      <div class="tabla-scroll"><table class="tabla cu-tabla">
        <thead><tr><th>Persona</th><th class="der">Pagó</th><th class="der">Le toca</th><th class="der">Saldo</th></tr></thead>
        <tbody>${bs.map((x) => `<tr><td>${esc(x.nombre)}</td><td class="der">${esc(peso(x.pago))}</td><td class="der">${esc(peso(x.toca))}</td><td class="der ${x.saldo > 0.009 ? 'mas' : x.saldo < -0.009 ? 'menos' : ''}">${x.saldo > 0.009 ? '+' : ''}${esc(peso(x.saldo))}</td></tr>`).join('')}</tbody>
      </table></div>
      <h3 class="cu-sub-t">¿Quién le paga a quién?</h3>
      ${pagos.length ? `<ul class="cu-pagos">${pagos.map((p) => `<li><b>${esc(p.de)}</b> <i class="fa-solid fa-arrow-right"></i> <b>${esc(p.a)}</b> <span class="cu-monto">${esc(peso(p.m))}</span></li>`).join('')}</ul>` : '<p class="vacio">Todo parejo: nadie le debe a nadie. 🎉</p>'}
      <p class="ayuda">Saldo en verde = le deben; en rojo = debe. Lo pagado con efectivo cuenta como pagado por quien sacó ese efectivo.</p>` : ''}`;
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

  // detalle de una lista de donde se gastó (un efectivo o una persona): ver, agregar y editar sus gastos
  const dF = crearDlg('dlg-cu-fuente', '<div id="cu-fuente-c"></div>');
  const tituloFuente = (id) => {
    const e = st.efectivo[id];
    if (e) return `💵 ${etqBolsa(id)}${e.persona && st.personas[e.persona] ? ` · lo sacó ${st.personas[e.persona].nombre}` : ''}`;
    return id === 'efectivo' ? '💵 Efectivo (sin asignar)' : `Pagó ${st.personas[id]?.nombre || ''}`;
  };
  function pintarFuente() {
    const id = st.fuente; const e = st.efectivo[id];
    if (!e && !st.personas[id] && id !== 'efectivo') { dF.close(); return; }
    const c = $('#cu-fuente-c');
    const enForm = dF.contains(document.activeElement) && document.activeElement.closest('form');
    const v0 = c.querySelector('[name=concepto]')?.value || ''; const v1 = c.querySelector('[name=monto]')?.value || '';
    const lista = gastos().filter(([, g]) => g.pago === id);
    const gastado = r2(lista.reduce((a, [, g]) => a + (g.monto || 0), 0));
    const queda = e ? quedaDe(id) : null;
    const pc = e && e.monto > 0 ? Math.min(100, Math.round((gastado / e.monto) * 100)) : 0;
    c.innerHTML = `
      <h2>${esc(tituloFuente(id))}</h2>
      <div class="cu-f-res">
        ${e ? `<div><b>${esc(peso(e.monto))}</b><small>Sacado</small></div>` : ''}
        <div><b>${esc(peso(gastado))}</b><small>Gastado (${lista.length})</small></div>
        ${e ? `<div class="${queda < 0 ? 'menos' : 'mas'}"><b>${esc(peso(queda))}</b><small>Queda</small></div>` : ''}
      </div>
      ${e ? `<div class="barra-prog ${queda < 0 ? 'rojo' : ''}"><span style="width:${pc}%"></span></div>` : ''}
      <form class="cu-f-nuevo" data-f="nuevo">
        <input name="concepto" maxlength="80" placeholder="Agregar gasto aquí: ¿en qué?" aria-label="Concepto" autocomplete="off" enterkeyhint="next" value="${esc(v0)}">
        <input name="monto" inputmode="decimal" placeholder="Monto" aria-label="Monto" autocomplete="off" enterkeyhint="done" value="${esc(v1)}">
        <button type="submit" class="b b-pri"><i class="fa-solid fa-plus"></i> Agregar</button>
      </form>
      ${lista.length ? `<ul class="cu-items">${lista.map(([gid, g]) => `
        <li class="cu-item">
          <button type="button" class="cu-fila" data-a="gasto" data-i="${esc(gid)}" title="Editar">
            <span class="cu-concepto">${esc(g.concepto)}</span>
            <span class="cu-quien">${esc(fechaTxt(g.creado))}${g.entre?.length ? ` · entre ${g.entre.filter((x) => st.personas[x]).length}` : ''} · toca para editar</span>
          </button>
          <span class="cu-monto">${esc(peso(g.monto))}</span>
        </li>`).join('')}</ul>` : '<p class="vacio">Todavía no hay gastos aquí.</p>'}
      <div class="dlg-botones">
        ${e ? '<button type="button" class="b b-sec" data-a="monto"><i class="fa-solid fa-pen"></i> Editar monto</button>' : ''}
        <button type="button" class="b b-pri" data-d="cancelar">Cerrar</button>
      </div>`;
    if (enForm) c.querySelector('[name=concepto]').focus();
  }
  const abrirFuente = (id) => { st.fuente = id; pintarFuente(); if (!dF.open) dF.showModal(); document.activeElement?.blur?.(); };
  dF.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'gasto') abrirGasto(b.dataset.i);
    else if (b.dataset.a === 'monto') abrirEf(st.fuente);
  });
  dF.addEventListener('click', (e) => { if (e.target.closest('[data-d="cancelar"]')) dF.close(); });
  dF.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-f="nuevo"]'); if (!f) return;
    e.preventDefault();
    const concepto = f.concepto.value.trim(); const monto = num(f.monto.value);
    if (!concepto || monto <= 0) { toast('Pon el concepto y el monto'); return; }
    const id = st.fuente;
    const queda = st.efectivo[id] ? r2(quedaDe(id) - monto) : null;
    f.concepto.value = ''; f.monto.value = ''; f.concepto.focus();
    guardar(() => set(push(ref(db, 'cuentas/gastos')), { concepto: concepto.slice(0, 80), monto, pago: id, creado: Date.now() }),
      queda === null ? 'Gasto agregado' : (queda < 0 ? `Ojo: te pasaste ${peso(-queda)} de ese efectivo` : `Rebajado. Quedan ${peso(queda)}`));
  });

  // editar gasto
  const dG = crearDlg('dlg-cuenta', `<form><h2>Editar gasto</h2>
    <label>Concepto <input name="concepto" maxlength="80" required autocomplete="off"></label>
    <label>Monto <input name="monto" inputmode="decimal" required autocomplete="off"></label>
    <label>De dónde salió <select name="pago"></select></label>
    <p class="ayuda">Si lo dejas igual, el gasto se queda en esa lista. Cámbialo para pasarlo a otra.</p>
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
    <label>Nota <input name="nota" maxlength="80" autocomplete="off" placeholder="Retiro del cajero, etc."></label>
    <label>¿Quién lo sacó? <select name="persona"></select></label>${btns(true)}</form>`);
  const fE = dE.querySelector('form'); let idE = null;
  const abrirEf = (id) => { const e = st.efectivo[id]; if (!e) return; idE = id; fE.monto.value = e.monto ?? ''; fE.nota.value = e.nota || ''; fE.persona.innerHTML = `<option value="">— nadie en particular —</option>${personas().map(([pid, p]) => `<option value="${esc(pid)}" ${e.persona === pid ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}`; dE.showModal(); document.activeElement?.blur?.(); };
  dE.querySelector('[data-d="quitar"]').addEventListener('click', () => {
    if (idE && confirm(Object.values(st.gastos).some((g) => g.pago === idE) ? 'Este efectivo ya tiene gastos asignados. Si lo quitas, esos gastos quedarán sin dinero asignado. ¿Quitarlo?' : '¿Quitar este efectivo?')) { dE.close(); guardar(() => remove(ref(db, `cuentas/efectivo/${idE}`)), 'Quitado'); }
  });
  fE.addEventListener('submit', (e) => {
    e.preventDefault();
    const monto = num(fE.monto.value);
    if (!idE || monto <= 0) { toast('Pon el monto'); return; }
    const id = idE; dE.close();
    guardar(() => update(ref(db, `cuentas/efectivo/${id}`), { monto, nota: fE.nota.value.trim().slice(0, 80) || null, persona: fE.persona.value || null }), 'Guardado');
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
    } else if (Object.values(st.gastos).some((g) => g.pago === id) || Object.values(st.efectivo).some((e) => e.persona === id)) {
      toast(`${p.nombre} tiene gastos o efectivo a su nombre: cámbialos antes de quitarlo`);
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
    if (!f.pago.value) { toast('Primero anota el efectivo que sacaste o agrega a las personas'); return; }
    st.pago = f.pago.value;
    const queda = st.efectivo[f.pago.value] ? r2(quedaDe(f.pago.value) - monto) : null;
    guardar(async () => {
      await set(push(ref(db, 'cuentas/gastos')), { concepto: concepto.slice(0, 80), monto, pago: f.pago.value, creado: Date.now() });
    }, queda === null ? '' : (queda < 0 ? `Ojo: te pasaste ${peso(-queda)} de ese efectivo` : `Rebajado. Quedan ${peso(queda)}`));
    f.concepto.value = ''; f.monto.value = ''; f.concepto.focus();
  });
  $('#cu-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-a="editar"]'); if (b) abrirGasto(b.dataset.i); });

  $('#cu-ef-nuevo').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget; const monto = num(f.monto.value);
    if (monto <= 0) { toast('Pon el monto'); return; }
    const dato = { monto, creado: Date.now() }; const nota = f.nota.value.trim();
    if (nota) dato.nota = nota.slice(0, 80);
    if (f.persona.value) dato.persona = f.persona.value;
    guardar(() => set(push(ref(db, 'cuentas/efectivo')), dato), 'Efectivo agregado');
    f.reset(); f.monto.focus();
  });
  // Gasto pagado con el efectivo: se rebaja solo del disponible
  $('#cu-ef-gasto').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const concepto = f.concepto.value.trim(); const monto = num(f.monto.value);
    if (!concepto || monto <= 0) { toast('Pon el concepto y el monto'); return; }
    const bid = f.bolsa.value;
    if (!bid || !st.efectivo[bid]) { toast('Primero anota el efectivo que sacaste'); return; }
    st.pago = bid;
    const queda = r2(quedaDe(bid) - monto);
    guardar(() => set(push(ref(db, 'cuentas/gastos')), { concepto: concepto.slice(0, 80), monto, pago: bid, creado: Date.now() }),
      queda < 0 ? `Ojo: te pasaste ${peso(-queda)} de ese efectivo` : `Rebajado. Quedan ${peso(queda)}`);
    f.reset(); f.concepto.focus();
  });
  const clicEfectivo = (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    if (b.dataset.a === 'editar-ef') abrirEf(b.dataset.i); else abrirGasto(b.dataset.i);
  };
  $('#cu-ef-lista').addEventListener('click', clicEfectivo);
  $('#cu-ef-bolsas').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) abrirFuente(b.dataset.i); }); // tocar un efectivo: ver y editar sus gastos
  const abrirDesdeFila = (e) => { const tr = e.target.closest('tr[data-fuente]'); if (tr && (e.type === 'click' || e.key === 'Enter')) abrirFuente(tr.dataset.fuente); };
  $('#cu-cuentas').addEventListener('click', abrirDesdeFila);
  $('#cu-cuentas').addEventListener('keydown', abrirDesdeFila);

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
