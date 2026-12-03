/* Panel › Calculadora: lista de compras (cosa, cantidad, precio) contra el efectivo disponible.
   La lista en uso se guarda sola en /gastos/calculadora de Firebase:
   { disponible, nombre, guardadaId, items: { id: { concepto, cantidad, precio, incluir, orden } } }
   y las cotizaciones guardadas con nombre en /gastos/guardadas/{id}:
   { nombre, categoria?, disponible, items, total, fecha } */
import {
  ref, onValue, set, update, push, remove, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export function iniciarCalculadora({ db, esc, toast }) {
  const $ = (s, r = document) => r.querySelector(s);
  const st = { disponible: 0, items: {}, nombre: '', guardadaId: '', guardadas: {}, sel: new Set(), editando: false,
    q: '', cat: 'todas', orden: 'reciente', vistaG: 'tarjetas', abiertas: new Set() };
  const RUTA = 'gastos/calculadora';

  const mx = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const dinero = (v) => mx.format(Number(v) || 0);
  const num = (v) => {
    const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
  };
  const subtotal = (x) => (Number(x.cantidad) || 0) * (Number(x.precio) || 0);
  const ordenados = () => Object.entries(st.items).sort(([, a], [, b]) => (a.orden || 0) - (b.orden || 0));
  const enUso = () => !!document.activeElement?.closest('#vista-calc');

  const pendientes = {};
  const sub = onValue(ref(db, RUTA), (snap) => {
    const v = snap.val() || {};
    // Lo que todavía se está guardando manda sobre lo que llega de Firebase
    const locales = st.items;
    st.items = v.items || {};
    Object.keys(pendientes).forEach((k) => { if (k !== 'disponible' && locales[k]) st.items[k] = locales[k]; });
    if (!('disponible' in pendientes)) st.disponible = Number(v.disponible) || 0;
    st.nombre = v.nombre || '';
    st.guardadaId = v.guardadaId || '';
    // Mientras escribes no se redibuja la lista (para no perder el cursor)
    if (enUso()) pintarTotales(); else pintarTodo();
  });

  const subGuardadas = onValue(ref(db, 'gastos/guardadas'), (snap) => {
    st.guardadas = snap.val() || {};
    pintarGuardadas();
    pintarEstado();
  });

  /* ---------- cotizaciones que se cargan solas una vez ----------
     Cada una se crea en "Mis cotizaciones" la primera vez que se abre el panel y queda marcada en
     /gastos/semillas/{clave}, así que no se repite aunque la borres. Precios con 5 decimales para que
     cada subtotal y el total coincidan con el ticket. */
  const SEMILLAS = {
    'ticket36-20261203': {
      nombre: 'Bebidas y hielo · Ticket 36 (3 dic)',
      categoria: 'Bebidas',
      items: [
        ['Squirt Toronja 2L', 55, 35.56364],
        ['Coca Cola de 2 Lts', 55, 42.50909],
        ['Agua Mineral Peñafiel 2L', 25, 31.24],
        ['Modelo Especial Bote 355 ML', 144, 17.91667],
        ['Barrilito 355 ml', 264, 12.2917],
        ['Corona Light 355 ML', 168, 15.83327],
        ['Bolsa de Hielo Grande', 40, 33],
        ['Hielo Barra de 1/4', 6, 53],
      ],
    },
  };
  const sembrando = new Set();
  onValue(ref(db, 'gastos/semillas'), (snap) => {
    const hechas = snap.val() || {};
    Object.entries(SEMILLAS).forEach(async ([clave, sm]) => {
      if (hechas[clave] || sembrando.has(clave)) return;
      sembrando.add(clave);
      try {
        const items = {};
        sm.items.forEach(([concepto, cantidad, precio], i) => {
          items[push(ref(db, `${RUTA}/items`)).key] = { concepto, cantidad, precio, incluir: true, orden: i + 1 };
        });
        const nueva = push(ref(db, 'gastos/guardadas'));
        await update(ref(db, 'gastos'), {
          [`guardadas/${nueva.key}`]: { nombre: sm.nombre, categoria: sm.categoria || null, disponible: 0, items, total: totalDe(items), fecha: serverTimestamp() },
          [`semillas/${clave}`]: true,
        });
        toast(`Se agregó la cotización "${sm.nombre}"`);
      } catch (err) { sembrando.delete(clave); toast(`Error: ${err.code || err.message}`); }
    });
  });

  // Guardado con pausa para no escribir en cada tecla
  function guardarLuego(clave, fn) {
    clearTimeout(pendientes[clave]);
    pendientes[clave] = setTimeout(() => {
      delete pendientes[clave];
      fn().catch((err) => toast(`Error: ${err.code || err.message}`));
    }, 400);
  }

  /* ---------- pintar ---------- */
  function fila([id, x]) {
    return `
      <div class="calc-fila ${x.incluir === false ? 'fuera' : ''}" data-id="${esc(id)}">
        <input type="checkbox" class="int-check" name="incluir" ${x.incluir === false ? '' : 'checked'} aria-label="Contar en el total" title="Contar en el total">
        <input name="concepto" class="c-concepto" maxlength="80" value="${esc(x.concepto)}" aria-label="Cosa">
        <input name="cantidad" class="c-num" type="number" min="0" step="any" inputmode="decimal" value="${esc(x.cantidad)}" aria-label="Cantidad">
        <input name="precio" class="c-num" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(x.precio)}" aria-label="Precio por pieza">
        <span class="c-sub">${dinero(subtotal(x))}</span>
        <button type="button" class="b b-sec b-ico" data-quitar aria-label="Quitar"><i class="fa-solid fa-trash"></i></button>
      </div>`;
  }

  function pintarTodo() {
    const disp = $('#calc-disponible');
    if (document.activeElement !== disp) disp.value = st.disponible || '';
    const lista = ordenados();
    $('#calc-filas').innerHTML = lista.length
      ? lista.map(fila).join('')
      : '<p class="int-vacio">Agrega abajo lo que vas a comprar.</p>';
    pintarTotales();
  }

  function pintarTotales() {
    const lista = ordenados();
    const contar = lista.filter(([, x]) => x.incluir !== false);
    const total = contar.reduce((s, [, x]) => s + subtotal(x), 0);
    const piezas = contar.reduce((s, [, x]) => s + (Number(x.cantidad) || 0), 0);
    const dif = st.disponible - total;
    const avance = st.disponible > 0 ? Math.min(100, Math.round((total / st.disponible) * 100)) : 0;
    $('#calc-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${dinero(st.disponible)}</div><div class="dato-t">Efectivo disponible</div></div>
      <div class="dato"><div class="dato-n">${dinero(total)}</div><div class="dato-t">Total de la lista · ${contar.length} ${contar.length === 1 ? 'cosa' : 'cosas'}, ${piezas} piezas</div>
        <div class="barra-prog ${dif < 0 ? 'excedida' : ''}"><span style="width:${avance}%"></span></div></div>
      <div class="dato ${dif < 0 ? 'no' : 'si'}"><div class="dato-n">${dinero(Math.abs(dif))}</div>
        <div class="dato-t">${dif < 0 ? 'Te falta' : 'Te sobra'}</div></div>`;
    $('#calc-total').innerHTML = `
      <div><span>Total</span><b>${dinero(total)}</b></div>
      <div><span>Efectivo disponible</span><b>${dinero(st.disponible)}</b></div>
      <div class="${dif < 0 ? 'rojo' : 'verde'}"><span>${dif < 0 ? 'Te falta' : 'Te sobra'}</span><b>${dinero(Math.abs(dif))}</b></div>
      ${lista.length > contar.length ? `<p class="ayuda">${lista.length - contar.length} cosa(s) sin palomita no se cuentan en el total.</p>` : ''}`;
    pintarEstado();
  }

  /* ---------- cotizaciones guardadas ---------- */
  const totalDe = (items) => Object.values(items || {}).filter((x) => x.incluir !== false).reduce((s, x) => s + subtotal(x), 0);
  // Huella para saber si la lista cambió desde que se guardó
  const firma = (items, disponible) => JSON.stringify([Number(disponible) || 0, Object.values(items || {})
    .sort((a, b) => (a.orden || 0) - (b.orden || 0))
    .map((x) => [x.concepto || '', Number(x.cantidad) || 0, Number(x.precio) || 0, x.incluir !== false])]);
  const guardadaActual = () => (st.guardadaId ? st.guardadas[st.guardadaId] : null);
  const sinGuardar = () => {
    const g = guardadaActual();
    if (!g) return Object.keys(st.items).length > 0;
    return firma(g.items, g.disponible) !== firma(st.items, st.disponible);
  };

  // Una cotización guardada se abre en modo consulta; con "Editar" se puede cambiar.
  const enConsulta = () => !!guardadaActual() && !st.editando && !sinGuardar();
  function pintarModo() {
    const consulta = enConsulta();
    $('#vista-calc').classList.toggle('solo-lectura', consulta);
    document.querySelectorAll('#calc-filas input, #calc-disponible').forEach((i) => { i.disabled = consulta; });
    $('#calc-editar').hidden = !consulta;
    $('#calc-guardar').hidden = consulta;
    $('#calc-cancelar-ed').hidden = consulta || !guardadaActual();
  }

  function pintarEstado() {
    pintarModo();
    const g = guardadaActual();
    $('#calc-estado').innerHTML = g
      ? `<i class="fa-solid fa-file-invoice-dollar"></i> <b>${esc(g.nombre)}</b>
         ${sinGuardar() ? '<span class="etq pend">Cambios sin guardar</span>' : '<span class="etq si">Guardada</span>'}
         ${enConsulta() ? '<span class="etq env"><i class="fa-solid fa-eye"></i> Solo consulta</span>' : g ? '<span class="etq admin"><i class="fa-solid fa-pen"></i> Editando</span>' : ''}`
      : `<i class="fa-solid fa-file-circle-plus"></i> <b>${esc(st.nombre || 'Cotización nueva')}</b>
         ${Object.keys(st.items).length ? '<span class="etq pend">Sin guardar</span>' : ''}`;
  }

  /* ---------- Mis cotizaciones: buscar, filtrar por categoría, ordenar, ver y comparar ---------- */
  const catDe = (g) => String(g.categoria || '').trim();
  const fechaG = (g, largo) => (g.fecha ? new Date(g.fecha).toLocaleString('es-MX', largo ? { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short' }) : '');
  const totalG = (g) => Number(g.total) || totalDe(g.items);
  const quitaAcentos = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const categorias = () => [...new Set(Object.values(st.guardadas).map(catDe).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

  function filtradas() {
    const q = quitaAcentos(st.q.trim());
    const l = Object.entries(st.guardadas).filter(([, g]) => {
      if (st.cat === '__sin' && catDe(g)) return false;
      if (st.cat !== 'todas' && st.cat !== '__sin' && catDe(g) !== st.cat) return false;
      if (!q) return true;
      return quitaAcentos(`${g.nombre} ${catDe(g)} ${Object.values(g.items || {}).map((x) => x.concepto).join(' ')}`).includes(q);
    });
    const por = {
      reciente: ([, a], [, b]) => (b.fecha || 0) - (a.fecha || 0),
      antigua: ([, a], [, b]) => (a.fecha || 0) - (b.fecha || 0),
      nombre: ([, a], [, b]) => String(a.nombre).localeCompare(String(b.nombre), 'es'),
      mayor: ([, a], [, b]) => totalG(b) - totalG(a),
      menor: ([, a], [, b]) => totalG(a) - totalG(b),
    }[st.orden];
    return l.sort(por);
  }

  function detalleItems(g) {
    const it = Object.values(g.items || {}).sort((a, b) => (a.orden || 0) - (b.orden || 0));
    if (!it.length) return '<p class="int-vacio">Sin cosas en esta cotización.</p>';
    return `<table class="tabla cz-tabla"><thead><tr><th class="izq">Cosa</th><th>Cant.</th><th>Precio</th><th>Subtotal</th></tr></thead>
      <tbody>${it.map((x) => `<tr class="${x.incluir === false ? 'fuera' : ''}"><td class="izq">${esc(x.concepto)}</td><td>${esc(x.cantidad)}</td><td>${dinero(x.precio)}</td><td>${dinero(subtotal(x))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td class="izq" colspan="3">Total</td><td>${dinero(totalDe(g.items))}</td></tr></tfoot></table>`;
  }

  function pintarGuardadas() {
    st.sel.forEach((gid) => { if (!st.guardadas[gid]) st.sel.delete(gid); });
    st.abiertas.forEach((gid) => { if (!st.guardadas[gid]) st.abiertas.delete(gid); });
    pintarBarraUnir();
    const todas = Object.entries(st.guardadas);
    const cats = categorias();
    if (st.cat !== 'todas' && st.cat !== '__sin' && !cats.includes(st.cat)) st.cat = 'todas';
    const sinCat = todas.filter(([, g]) => !catDe(g)).length;
    $('#calc-cats').innerHTML = todas.length ? `
      <button type="button" class="chip ${st.cat === 'todas' ? 'activo' : ''}" data-cat="todas">Todas (${todas.length})</button>
      ${cats.map((c) => `<button type="button" class="chip ${st.cat === c ? 'activo' : ''}" data-cat="${esc(c)}">${esc(c)} (${todas.filter(([, g]) => catDe(g) === c).length})</button>`).join('')}
      ${cats.length && sinCat ? `<button type="button" class="chip ${st.cat === '__sin' ? 'activo' : ''}" data-cat="__sin">Sin categoría (${sinCat})</button>` : ''}` : '';
    document.querySelectorAll('#calc-vistas .chip').forEach((c) => c.classList.toggle('activo', c.dataset.vg === st.vistaG));

    const lista = filtradas();
    const totales = lista.map(([, g]) => totalG(g));
    $('#calc-g-resumen').textContent = !todas.length ? '' : lista.length
      ? `${lista.length} ${lista.length === 1 ? 'cotización' : 'cotizaciones'}${lista.length > 1 ? ` · de ${dinero(Math.min(...totales))} a ${dinero(Math.max(...totales))}` : ''}`
      : 'Ninguna cotización coincide con tu búsqueda.';
    if (!todas.length) { $('#calc-guardadas').innerHTML = '<p class="int-vacio">Todavía no guardas ninguna cotización.</p>'; return; }
    if (!lista.length) { $('#calc-guardadas').innerHTML = ''; return; }

    const menor = Infinity; // cada cotización suele ser de cosas distintas: el verde de "más barata" solo se usa al comparar
    if (st.vistaG === 'tabla') {
      $('#calc-guardadas').innerHTML = `<div class="tabla-scroll"><table class="tabla cz-lista">
        <thead><tr><th></th><th class="izq">Cotización</th><th class="izq">Categoría</th><th>Cosas</th><th>Total</th><th>Falta / Sobra</th><th class="izq">Fecha</th><th></th></tr></thead>
        <tbody>${lista.map(([gid, g]) => {
    const total = totalG(g); const dif = (Number(g.disponible) || 0) - total; const n = Object.keys(g.items || {}).length;
    return `<tr class="${st.sel.has(gid) ? 'elegida' : ''} ${gid === st.guardadaId ? 'abierta' : ''}">
            <td><input type="checkbox" class="int-check" data-sel="${esc(gid)}" ${st.sel.has(gid) ? 'checked' : ''} aria-label="Seleccionar"></td>
            <td class="izq"><button type="button" class="enlace cz-nom" data-ver-g="${esc(gid)}">${esc(g.nombre)}</button>${gid === st.guardadaId ? ' <span class="etq env">Abierta</span>' : ''}</td>
            <td class="izq">${catDe(g) ? `<span class="etq admin">${esc(catDe(g))}</span>` : ''}</td>
            <td>${n}</td><td class="${total === menor ? 'verde' : ''}"><b>${dinero(total)}</b></td>
            <td class="${dif < 0 ? 'rojo' : 'verde'}">${dif < 0 ? 'Falta' : 'Sobra'} ${dinero(Math.abs(dif))}</td>
            <td class="izq">${esc(fechaG(g))}</td>
            <td class="cz-acc"><button type="button" class="b b-pri" data-abrir="${esc(gid)}">Abrir</button>
              <button type="button" class="b b-sec b-ico" data-organizar="${esc(gid)}" aria-label="Nombre y categoría"><i class="fa-solid fa-tag"></i></button>
              <button type="button" class="b b-sec b-ico" data-borrar-g="${esc(gid)}" aria-label="Borrar"><i class="fa-solid fa-trash"></i></button></td>
          </tr>${st.abiertas.has(gid) ? `<tr class="cz-det"><td></td><td colspan="7">${detalleItems(g)}</td></tr>` : ''}`;
  }).join('')}</tbody></table></div>`;
      return;
    }
    $('#calc-guardadas').innerHTML = lista.map(([gid, g]) => {
      const total = totalG(g);
      const dif = (Number(g.disponible) || 0) - total;
      const n = Object.keys(g.items || {}).length;
      const abierta = st.abiertas.has(gid);
      return `
        <article class="cz ${gid === st.guardadaId ? 'abierta' : ''} ${st.sel.has(gid) ? 'elegida' : ''}">
          <div class="cz-cab">
            <input type="checkbox" class="int-check" data-sel="${esc(gid)}" ${st.sel.has(gid) ? 'checked' : ''} aria-label="Seleccionar para unir o comparar">
            <button type="button" class="cz-titulo" data-ver-g="${esc(gid)}" aria-expanded="${abierta}">
              <span class="cz-nombre">${esc(g.nombre)}</span>
              <span class="cz-meta">${catDe(g) ? `<span class="etq admin">${esc(catDe(g))}</span>` : ''}${gid === st.guardadaId ? '<span class="etq env">Abierta</span>' : ''}<span>${n} ${n === 1 ? 'cosa' : 'cosas'}</span><span>${esc(fechaG(g, true))}</span></span>
            </button>
            <div class="cz-total"><b class="${total === menor ? 'verde' : ''}">${dinero(total)}</b>
              <small class="${dif < 0 ? 'rojo' : 'verde'}">${dif < 0 ? 'Falta' : 'Sobra'} ${dinero(Math.abs(dif))}</small></div>
          </div>
          ${abierta ? `<div class="cz-cuerpo">${detalleItems(g)}</div>` : ''}
          <div class="cz-btns">
            <button type="button" class="b b-sec" data-ver-g="${esc(gid)}"><i class="fa-solid fa-${abierta ? 'chevron-up' : 'eye'}"></i> ${abierta ? 'Ocultar' : 'Ver cosas'}</button>
            <button type="button" class="b b-pri" data-abrir="${esc(gid)}"><i class="fa-solid fa-folder-open"></i> Abrir</button>
            <button type="button" class="b b-sec b-ico" data-organizar="${esc(gid)}" title="Nombre y categoría" aria-label="Nombre y categoría"><i class="fa-solid fa-tag"></i></button>
            <button type="button" class="b b-sec b-ico" data-borrar-g="${esc(gid)}" title="Borrar" aria-label="Borrar"><i class="fa-solid fa-trash"></i></button>
          </div>
        </article>`;
    }).join('');
  }

  function pintarBarraUnir() {
    const n = st.sel.size;
    const total = [...st.sel].reduce((s, gid) => s + totalDe(st.guardadas[gid]?.items), 0);
    $('#calc-unir').disabled = n < 2;
    $('#calc-comparar').disabled = n < 2;
    $('#calc-unir-txt').textContent = n < 2
      ? 'Marca 2 o más cotizaciones para compararlas o unirlas'
      : `${n} seleccionadas · total ${dinero(total)}`;
  }

  // Junta las cosas de varias cotizaciones. Si la misma cosa (mismo nombre y precio)
  // aparece en varias, se suman las cantidades en un solo renglón.
  function unir(ids) {
    const items = {};
    const porClave = {};
    let orden = 0;
    ids.forEach((gid) => {
      Object.values(st.guardadas[gid].items || {})
        .sort((a, b) => (a.orden || 0) - (b.orden || 0))
        .forEach((x) => {
          const clave = `${String(x.concepto || '').trim().toLowerCase()}|${Number(x.precio) || 0}`;
          const ya = porClave[clave];
          if (ya) {
            ya.cantidad = Math.round(((Number(ya.cantidad) || 0) + (Number(x.cantidad) || 0)) * 100) / 100;
            ya.incluir = ya.incluir || x.incluir !== false;
            return;
          }
          const id = push(ref(db, `${RUTA}/items`)).key;
          items[id] = {
            concepto: x.concepto || '', cantidad: Number(x.cantidad) || 0, precio: Number(x.precio) || 0, incluir: x.incluir !== false, orden: ++orden,
          };
          porClave[clave] = items[id];
        });
    });
    return items;
  }

  function cancelarPendientes() {
    Object.keys(pendientes).forEach((k) => { clearTimeout(pendientes[k]); delete pendientes[k]; });
  }
  // Cambia la lista en uso (abrir una guardada o empezar una nueva)
  async function cargar({ items = {}, disponible = 0, nombre = '', guardadaId = '' }) {
    cancelarPendientes();
    Object.assign(st, { items: structuredClone(items), disponible, nombre, guardadaId, editando: false });
    pintarTodo();
    await set(ref(db, RUTA), { items, disponible, nombre, guardadaId });
  }

  /* ---------- eventos ---------- */
  $('#calc-disponible').addEventListener('input', (e) => {
    st.disponible = num(e.target.value);
    pintarTotales();
    guardarLuego('disponible', () => set(ref(db, `${RUTA}/disponible`), st.disponible));
  });

  function leerFila(f) {
    const id = f.dataset.id;
    st.items[id] = {
      ...st.items[id],
      concepto: f.querySelector('[name=concepto]').value.trim(),
      cantidad: num(f.querySelector('[name=cantidad]').value),
      precio: num(f.querySelector('[name=precio]').value),
      incluir: f.querySelector('[name=incluir]').checked,
    };
    f.classList.toggle('fuera', !st.items[id].incluir);
    f.querySelector('.c-sub').textContent = dinero(subtotal(st.items[id]));
    pintarTotales();
    const { concepto, cantidad, precio, incluir } = st.items[id];
    guardarLuego(id, () => update(ref(db, `${RUTA}/items/${id}`), { concepto, cantidad, precio, incluir }));
  }
  $('#calc-filas').addEventListener('input', (e) => { const f = e.target.closest('.calc-fila'); if (f) leerFila(f); });
  $('#calc-filas').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-quitar]');
    if (!b) return;
    const id = b.closest('.calc-fila').dataset.id;
    clearTimeout(pendientes[id]);
    delete pendientes[id];
    delete st.items[id];
    pintarTodo();
    try { await remove(ref(db, `${RUTA}/items/${id}`)); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-nuevo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const datos = {
      concepto: f.concepto.value.trim(),
      cantidad: num(f.cantidad.value) || 1,
      precio: num(f.precio.value),
      incluir: true,
      orden: Math.max(0, ...Object.values(st.items).map((x) => x.orden || 0)) + 1,
    };
    if (!datos.concepto) { f.concepto.focus(); return; }
    const nuevo = push(ref(db, `${RUTA}/items`));
    st.items[nuevo.key] = datos;
    f.reset();
    pintarTodo();
    f.concepto.focus();
    try { await set(nuevo, datos); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-guardar').addEventListener('click', async () => {
    if (!Object.keys(st.items).length) { toast('Agrega al menos una cosa antes de guardar'); return; }
    const g = guardadaActual();
    const d = await pedirDatos({ titulo: g ? 'Guardar cotización' : 'Guardar cotización nueva', nombre: g?.nombre || st.nombre || '', categoria: g ? catDe(g) : '' });
    if (!d) return;
    const { nombre } = d;
    const datos = {
      nombre, categoria: d.categoria || null, disponible: st.disponible, items: structuredClone(st.items), total: totalDe(st.items), fecha: serverTimestamp(),
    };
    try {
      // Mismo nombre que la abierta = se actualiza; nombre distinto = se guarda como otra cotización
      const destino = g && g.nombre === nombre ? ref(db, `gastos/guardadas/${st.guardadaId}`) : push(ref(db, 'gastos/guardadas'));
      await set(destino, datos);
      st.nombre = nombre;
      st.guardadaId = destino.key;
      st.editando = false;
      await update(ref(db, RUTA), { nombre, guardadaId: destino.key });
      pintarGuardadas();
      pintarEstado();
      toast(g && g.nombre === nombre ? 'Cotización actualizada' : `Cotización "${nombre}" guardada`);
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-editar').addEventListener('click', () => {
    st.editando = true;
    pintarEstado();
    $('#calc-nuevo').concepto.focus();
    toast('Ya puedes editar. Al terminar presiona "Guardar cotización".');
  });

  $('#calc-cancelar-ed').addEventListener('click', async () => {
    const g = guardadaActual();
    if (!g) return;
    if (sinGuardar() && !confirm('¿Descartar los cambios y regresar a como estaba guardada?')) return;
    try {
      await cargar({ items: g.items || {}, disponible: Number(g.disponible) || 0, nombre: g.nombre, guardadaId: st.guardadaId });
      toast('Cambios descartados');
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-nueva-cot').addEventListener('click', async () => {
    if (sinGuardar() && !confirm('Tienes cambios sin guardar en esta lista. ¿Empezar una nueva de todos modos?')) return;
    try {
      await cargar({ disponible: st.disponible });
      toast('Lista nueva (tu efectivo disponible se queda)');
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-guardadas').addEventListener('change', (e) => {
    const c = e.target.closest('[data-sel]');
    if (!c) return;
    if (c.checked) st.sel.add(c.dataset.sel); else st.sel.delete(c.dataset.sel);
    c.closest('.cz, tr')?.classList.toggle('elegida', c.checked);
    pintarBarraUnir();
  });

  $('#calc-unir').addEventListener('click', async () => {
    // En el orden en que aparecen en la lista
    const ids = Object.entries(st.guardadas).sort(([, a], [, b]) => (b.fecha || 0) - (a.fecha || 0))
      .map(([gid]) => gid).filter((gid) => st.sel.has(gid));
    if (ids.length < 2) return;
    if (sinGuardar() && !confirm('La lista actual tiene cambios sin guardar y se va a reemplazar. ¿Continuar?')) return;
    const nombres = ids.map((gid) => st.guardadas[gid].nombre);
    const disponible = st.disponible || Math.max(...ids.map((gid) => Number(st.guardadas[gid].disponible) || 0));
    try {
      await cargar({ items: unir(ids), disponible, nombre: nombres.join(' + ').slice(0, 80), guardadaId: '' });
      st.sel.clear();
      pintarGuardadas();
      $('#vista-calc').scrollIntoView({ behavior: 'smooth' });
      toast(`Uniste ${ids.length} cotizaciones. Revisa la lista y presiona "Guardar cotización".`);
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  /* ---- organizar: buscar, categorías, orden, vista, ver cosas, comparar ---- */
  $('#calc-buscar').addEventListener('input', (e) => { st.q = e.target.value; pintarGuardadas(); });
  $('#calc-orden').addEventListener('change', (e) => { st.orden = e.target.value; pintarGuardadas(); });
  $('#calc-cats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { st.cat = b.dataset.cat; pintarGuardadas(); } });
  $('#calc-vistas').addEventListener('click', (e) => { const b = e.target.closest('[data-vg]'); if (b) { st.vistaG = b.dataset.vg; pintarGuardadas(); } });
  $('#calc-guardadas').addEventListener('click', (e) => {
    const v = e.target.closest('[data-ver-g]');
    if (v) { const gid = v.dataset.verG; if (st.abiertas.has(gid)) st.abiertas.delete(gid); else st.abiertas.add(gid); pintarGuardadas(); return; }
    const o = e.target.closest('[data-organizar]');
    if (o) organizar(o.dataset.organizar);
  });

  // Diálogo para poner nombre y categoría (al guardar y al organizar)
  const dN = document.createElement('dialog');
  dN.id = 'dlg-cot-datos';
  dN.innerHTML = `<form><h2 id="cd-t">Cotización</h2>
    <label>Nombre <input name="nombre" maxlength="80" required autocomplete="off" placeholder="Ej. Refrescos Costco"></label>
    <label>Categoría <input name="categoria" maxlength="30" list="cd-cats" autocomplete="off" placeholder="Ej. Bebidas, Comida, Decoración…"></label>
    <datalist id="cd-cats"></datalist>
    <p class="ayuda">La categoría sirve para agrupar tus cotizaciones y filtrarlas. Puedes escribir una nueva o elegir una que ya usaste.</p>
    <div class="dlg-botones"><button type="button" class="b b-sec" data-d="cancelar">Cancelar</button><button type="submit" class="b b-pri">Guardar</button></div></form>`;
  document.body.appendChild(dN);
  const fN = dN.querySelector('form');
  let resolverN = null;
  const pedirDatos = ({ titulo, nombre, categoria }) => new Promise((ok) => {
    resolverN = ok;
    $('#cd-t', dN).textContent = titulo;
    fN.nombre.value = nombre || ''; fN.categoria.value = categoria || '';
    const sug = [...new Set([...categorias(), 'Bebidas', 'Comida', 'Decoración', 'Música', 'Fotografía', 'Otros'])];
    $('#cd-cats', dN).innerHTML = sug.map((c) => `<option value="${esc(c)}">`).join('');
    dN.showModal(); fN.nombre.focus();
  });
  const cerrarN = (v) => { const r = resolverN; resolverN = null; if (dN.open) dN.close(); if (r) r(v); };
  dN.addEventListener('close', () => { if (resolverN) cerrarN(null); });
  dN.querySelector('[data-d="cancelar"]').addEventListener('click', () => cerrarN(null));
  fN.addEventListener('submit', (e) => { e.preventDefault(); const nombre = fN.nombre.value.trim().slice(0, 80); if (!nombre) return; cerrarN({ nombre, categoria: fN.categoria.value.trim().slice(0, 30) }); });

  async function organizar(gid) {
    const g = st.guardadas[gid]; if (!g) return;
    const d = await pedirDatos({ titulo: 'Nombre y categoría', nombre: g.nombre, categoria: catDe(g) });
    if (!d) return;
    try {
      await update(ref(db, `gastos/guardadas/${gid}`), { nombre: d.nombre, categoria: d.categoria || null });
      if (gid === st.guardadaId) { st.nombre = d.nombre; await update(ref(db, RUTA), { nombre: d.nombre }); }
      toast('Guardado');
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  }

  // Comparar: una columna por cotización y un renglón por cosa; el precio más bajo de cada cosa va en verde
  const dC = document.createElement('dialog');
  dC.id = 'dlg-cot-comparar';
  dC.innerHTML = '<h2>Comparar cotizaciones</h2><div id="cc-tabla" class="tabla-scroll"></div><p class="ayuda" id="cc-ayuda"></p><div class="dlg-botones"><button type="button" class="b b-pri" data-d="cerrar">Cerrar</button></div>';
  document.body.appendChild(dC);
  dC.addEventListener('click', (e) => { if (e.target === dC || e.target.closest('[data-d="cerrar"]')) dC.close(); });
  $('#calc-comparar').addEventListener('click', () => {
    const ids = filtradasTodas().map(([gid]) => gid).filter((gid) => st.sel.has(gid));
    if (ids.length < 2) return;
    const gs = ids.map((gid) => st.guardadas[gid]);
    const clave = (x) => quitaAcentos(String(x.concepto || '').trim());
    const filas = new Map();
    gs.forEach((g, i) => Object.values(g.items || {}).forEach((x) => {
      const k = clave(x);
      if (!filas.has(k)) filas.set(k, { nombre: x.concepto, celdas: new Array(gs.length).fill(null) });
      const f = filas.get(k);
      const prev = f.celdas[i];
      f.celdas[i] = prev ? { cantidad: prev.cantidad + (Number(x.cantidad) || 0), precio: Number(x.precio) || prev.precio, sub: prev.sub + subtotal(x), fuera: prev.fuera && x.incluir === false } : { cantidad: Number(x.cantidad) || 0, precio: Number(x.precio) || 0, sub: subtotal(x), fuera: x.incluir === false };
    }));
    const totales = gs.map((g) => totalDe(g.items));
    const mejorT = Math.min(...totales);
    const filasTxt = [...filas.values()].sort((a, b) => (b.celdas.filter(Boolean).length - a.celdas.filter(Boolean).length) || String(a.nombre).localeCompare(String(b.nombre), 'es')).map((f) => {
      const precios = f.celdas.filter((c) => c && c.precio > 0).map((c) => c.precio);
      const mejor = precios.length > 1 ? Math.min(...precios) : null;
      return `<tr><td class="izq"><b>${esc(f.nombre)}</b></td>${f.celdas.map((c) => (c ? `<td class="${c.fuera ? 'fuera' : ''} ${mejor !== null && c.precio === mejor ? 'mejor' : ''}">${dinero(c.precio)} <small>× ${esc(c.cantidad)}</small><br><b>${dinero(c.sub)}</b></td>` : '<td class="sin">—</td>')).join('')}</tr>`;
    }).join('');
    $('#cc-tabla', dC).innerHTML = `<table class="tabla cc"><thead><tr><th class="izq">Cosa</th>${gs.map((g) => `<th>${esc(g.nombre)}${catDe(g) ? `<br><small>${esc(catDe(g))}</small>` : ''}</th>`).join('')}</tr></thead>
      <tbody>${filasTxt}</tbody>
      <tfoot><tr><td class="izq">Total</td>${totales.map((t) => `<td class="${t === mejorT ? 'mejor' : ''}">${dinero(t)}</td>`).join('')}</tr></tfoot></table>`;
    $('#cc-ayuda', dC).textContent = 'En verde, el precio por pieza más bajo de cada cosa y el total más bajo. Las cosas que no están en una cotización salen con guion.';
    dC.showModal(); document.activeElement?.blur?.();
  });
  const filtradasTodas = () => Object.entries(st.guardadas).sort(([, a], [, b]) => (b.fecha || 0) - (a.fecha || 0));

  $('#calc-guardadas').addEventListener('click', async (e) => {
    const abrir = e.target.closest('[data-abrir]');
    const borrar = e.target.closest('[data-borrar-g]');
    try {
      if (abrir) {
        const gid = abrir.dataset.abrir;
        const g = st.guardadas[gid];
        if (!g) return;
        if (sinGuardar() && !confirm('La lista actual tiene cambios sin guardar y se va a reemplazar. ¿Continuar?')) return;
        await cargar({ items: g.items || {}, disponible: Number(g.disponible) || 0, nombre: g.nombre, guardadaId: gid });
        $('#vista-calc').scrollIntoView({ behavior: 'smooth' });
        toast(`Abriste "${g.nombre}"`);
      } else if (borrar) {
        const gid = borrar.dataset.borrarG;
        const g = st.guardadas[gid];
        if (!g || !confirm(`¿Borrar la cotización "${g.nombre}"?`)) return;
        await remove(ref(db, `gastos/guardadas/${gid}`));
        if (gid === st.guardadaId) {
          st.guardadaId = '';
          await update(ref(db, RUTA), { guardadaId: '' });
        }
        toast('Cotización borrada');
      }
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  $('#calc-excel').addEventListener('click', () => {
    const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const filas = [['Cosa', 'Cantidad', 'Precio', 'Subtotal', 'Cuenta en el total'].map(celda).join(',')];
    let total = 0;
    ordenados().forEach(([, x]) => {
      if (x.incluir !== false) total += subtotal(x);
      filas.push([x.concepto, x.cantidad, x.precio, subtotal(x), x.incluir === false ? 'No' : 'Sí'].map(celda).join(','));
    });
    filas.push('', ['Total', '', '', total].map(celda).join(','), ['Efectivo disponible', '', '', st.disponible].map(celda).join(','),
      [st.disponible - total < 0 ? 'Te falta' : 'Te sobra', '', '', Math.abs(st.disponible - total)].map(celda).join(','));
    const blob = new Blob([`﻿${filas.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const nombre = (guardadaActual()?.nombre || 'calculadora').replace(/[^\w\sáéíóúñÁÉÍÓÚÑ-]/g, '').trim().replace(/\s+/g, '-');
    a.download = `${nombre}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  /* ---------- recibo por WhatsApp (texto o imagen) ---------- */
  const NOVIOS = `${window.INVITACION?.novios?.nombre1 || 'Carlos'} & ${window.INVITACION?.novios?.nombre2 || 'Monse'}`;
  const fechaLarga = () => new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
  const cant = (v) => (Number(v) || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 });

  function datosRecibo() {
    const f = $('#form-recibo');
    const cosas = ordenados().map(([, x]) => x).filter((x) => x.incluir !== false);
    const total = cosas.reduce((s, x) => s + subtotal(x), 0);
    return {
      titulo: guardadaActual()?.nombre || st.nombre || 'Cotización',
      cosas, total,
      efectivo: f.efectivo.checked,
      mensaje: f.mensaje.value.trim(),
    };
  }

  function textoRecibo(r) {
    const dif = st.disponible - r.total;
    return [
      r.mensaje,
      r.mensaje ? '' : null,
      `🧾 *Cotización: ${r.titulo}*`,
      `Boda ${NOVIOS} · ${fechaLarga()}`,
      '',
      ...r.cosas.map((x) => `• ${x.concepto}\n   ${cant(x.cantidad)} × ${dinero(x.precio)} = *${dinero(subtotal(x))}*`),
      '',
      `*TOTAL: ${dinero(r.total)}*`,
      ...(r.efectivo ? [`Efectivo disponible: ${dinero(st.disponible)}`, `${dif < 0 ? 'Falta' : 'Sobra'}: ${dinero(Math.abs(dif))}`] : []),
    ].filter((l) => l !== null).join('\n');
  }

  function pintarVistaRecibo() { $('#recibo-vista').textContent = textoRecibo(datosRecibo()); }

  async function imagenRecibo(r) {
    try { await Promise.all([document.fonts.load('48px MonteCarlo'), document.fonts.load('600 20px Outfit'), document.fonts.load('400 20px Outfit')]); } catch (e) { /* sin fuente: usa la del sistema */ }
    const W = 600;
    const FILA = 58;
    const extra = r.efectivo ? 70 : 0;
    const H = 200 + r.cosas.length * FILA + 120 + extra + 60;
    const k = 2;
    const cv = document.createElement('canvas');
    cv.width = W * k; cv.height = H * k;
    const c = cv.getContext('2d');
    c.scale(k, k);
    const AZUL = '#1f3557'; const ORO = '#b3813d'; const GRIS = '#77716b'; const TXT = '#2b2a28';
    c.fillStyle = '#fffdf9'; c.fillRect(0, 0, W, H);
    // Encabezado
    c.fillStyle = AZUL; c.fillRect(0, 0, W, 120);
    c.fillStyle = ORO; c.fillRect(0, 120, W, 4);
    c.textAlign = 'center';
    c.fillStyle = '#e9cf9c'; c.font = '52px MonteCarlo, cursive';
    c.fillText(NOVIOS, W / 2, 68);
    c.fillStyle = '#ffffff'; c.font = '500 14px Outfit, sans-serif';
    c.fillText('C O T I Z A C I Ó N', W / 2, 100);
    // Título y fecha
    const recorta = (t, max) => { let s = String(t); while (s.length > 1 && c.measureText(s).width > max) s = s.slice(0, -1); return s === String(t) ? s : `${s.trimEnd()}…`; };
    c.fillStyle = TXT; c.font = '600 22px Outfit, sans-serif';
    c.fillText(recorta(r.titulo, W - 60), W / 2, 162);
    c.fillStyle = GRIS; c.font = '400 14px Outfit, sans-serif';
    c.fillText(fechaLarga(), W / 2, 184);
    // Renglones
    let y = 200;
    r.cosas.forEach((x, i) => {
      if (i % 2 === 0) { c.fillStyle = '#f7f4ee'; c.fillRect(24, y, W - 48, FILA); }
      c.textAlign = 'left'; c.fillStyle = TXT; c.font = '500 17px Outfit, sans-serif';
      c.fillText(recorta(x.concepto, W - 230), 40, y + 25);
      c.fillStyle = GRIS; c.font = '400 13px Outfit, sans-serif';
      c.fillText(`${cant(x.cantidad)} × ${dinero(x.precio)}`, 40, y + 45);
      c.textAlign = 'right'; c.fillStyle = TXT; c.font = '600 17px Outfit, sans-serif';
      c.fillText(dinero(subtotal(x)), W - 40, y + 35);
      y += FILA;
    });
    // Total
    y += 18;
    c.strokeStyle = ORO; c.lineWidth = 2; c.setLineDash([6, 5]);
    c.beginPath(); c.moveTo(24, y); c.lineTo(W - 24, y); c.stroke(); c.setLineDash([]);
    y += 48;
    c.textAlign = 'left'; c.fillStyle = AZUL; c.font = '700 24px Outfit, sans-serif'; c.fillText('TOTAL', 40, y);
    c.textAlign = 'right'; c.fillText(dinero(r.total), W - 40, y);
    c.textAlign = 'left'; c.fillStyle = GRIS; c.font = '400 13px Outfit, sans-serif';
    c.fillText(`${r.cosas.length} ${r.cosas.length === 1 ? 'concepto' : 'conceptos'}`, 40, y + 22);
    if (r.efectivo) {
      const dif = st.disponible - r.total;
      y += 58;
      c.font = '400 16px Outfit, sans-serif'; c.fillStyle = TXT;
      c.textAlign = 'left'; c.fillText('Efectivo disponible', 40, y);
      c.textAlign = 'right'; c.fillText(dinero(st.disponible), W - 40, y);
      y += 26;
      c.font = '600 16px Outfit, sans-serif'; c.fillStyle = dif < 0 ? '#b0473f' : '#2f8a4c';
      c.textAlign = 'left'; c.fillText(dif < 0 ? 'Falta' : 'Sobra', 40, y);
      c.textAlign = 'right'; c.fillText(dinero(Math.abs(dif)), W - 40, y);
    }
    // Pie
    c.textAlign = 'center'; c.fillStyle = ORO; c.font = '400 13px Outfit, sans-serif';
    c.fillText('Boda · 19 de diciembre de 2026', W / 2, H - 24);
    return new Promise((ok) => cv.toBlob(ok, 'image/png'));
  }

  $('#calc-whatsapp').addEventListener('click', () => {
    if (!ordenados().some(([, x]) => x.incluir !== false)) { toast('La lista está vacía'); return; }
    pintarVistaRecibo();
    $('#dlg-recibo').showModal();
  });
  $('#form-recibo').addEventListener('input', pintarVistaRecibo);
  $('#cerrar-recibo').addEventListener('click', () => $('#dlg-recibo').close());

  $('#form-recibo').addEventListener('submit', (e) => {
    e.preventDefault();
    const tel = e.currentTarget.telefono.value.replace(/\D/g, '');
    if (tel && tel.length !== 10 && tel.length !== 12) { toast('El teléfono debe tener 10 dígitos'); return; }
    const destino = tel ? (tel.length === 10 ? `52${tel}` : tel) : '';
    window.open(`https://wa.me/${destino}?text=${encodeURIComponent(textoRecibo(datosRecibo()))}`, '_blank', 'noopener');
    $('#dlg-recibo').close();
  });

  $('#recibo-imagen').addEventListener('click', async () => {
    const r = datosRecibo();
    const blob = await imagenRecibo(r);
    const nombre = `cotizacion-${r.titulo.replace(/[^\wáéíóúñ-]+/gi, '-').toLowerCase()}.png`;
    const archivo = new File([blob], nombre, { type: 'image/png' });
    // En el celular abre "Compartir" (eliges WhatsApp); en la computadora se descarga
    if (navigator.canShare?.({ files: [archivo] })) {
      try { await navigator.share({ files: [archivo], title: `Cotización: ${r.titulo}` }); } catch (err) { /* canceló */ }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Se descargó la imagen del recibo: adjúntala en tu chat de WhatsApp');
  });

  return () => { sub(); subGuardadas(); };
}
