/* Panel › Gastos › Sobres: marca qué proveedores ya tienen su sobre con el dinero apartado.
   Lee /gastos/proveedores y /gastos/pagos (solo lectura) y guarda las marcas en /gastos/sobres/{proveedorId}
   { apartado: true, fecha: 'YYYY-MM-DD' }. No modifica la pantalla de proveedores. */
import { ref, onValue, set, update, remove } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

export function iniciarSobres({ db, esc, toast }) {
  const $ = (s, r = document) => r.querySelector(s);
  const st = { proveedores: {}, pagos: {}, sobres: {}, filtro: 'todos', sub: 'prov' };

  const mx = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const dinero = (v) => mx.format(Number(v) || 0);
  const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0);
  const hoy = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const fechaTxt = (f) => (f ? new Date(`${f}T12:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const pagadoDe = (pid) => Object.values(st.pagos).filter((m) => m.proveedor === pid).reduce((s, m) => s + (Number(m.monto) || 0), 0);

  const lista = () => Object.entries(st.proveedores)
    .filter(([, p]) => (Number(p.total) || 0) > 0)
    .sort(([, a], [, b]) => (a.orden ?? 0) - (b.orden ?? 0) || String(a.nombre).localeCompare(b.nombre));
  const saldoCero = (pid) => (Number(st.proveedores[pid]?.total) || 0) > 0 && (Number(st.proveedores[pid].total) || 0) - pagadoDe(pid) <= 0;
  const marcadoPagado = (pid) => st.sobres[pid]?.pagado === true; // botón «Marcar como pagado»
  const liquidado = (pid) => saldoCero(pid) || marcadoPagado(pid);
  const faltaDe = (pid) => Math.max(0, (Number(st.proveedores[pid]?.total) || 0) - pagadoDe(pid));
  const aparto = (pid) => !liquidado(pid) && st.sobres[pid]?.apartado === true;
  const montoApartado = (pid) => (st.sobres[pid]?.monto != null ? Number(st.sobres[pid].monto) : faltaDe(pid));

  function pintar() {
    const todos = lista();
    const pagados = todos.filter(([pid]) => liquidado(pid));
    const apartados = todos.filter(([pid]) => aparto(pid));
    const sin = todos.filter(([pid]) => !liquidado(pid) && !aparto(pid));
    const sum = (arr, f) => arr.reduce((s, [pid, p]) => s + f(pid, p), 0);
    const total = sum(todos, (_, p) => Number(p.total) || 0);
    const ya = sum(apartados, (pid) => montoApartado(pid));
    const falta = sum(sin, (pid) => faltaDe(pid));
    const pag = sum(pagados, (_, p) => Number(p.total) || 0);
    $('#sobres-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${dinero(total)}</div><div class="dato-t">Costo total · ${todos.length} proveedores</div></div>
      <div class="dato si"><div class="dato-n">${dinero(pag)}</div><div class="dato-t">Ya pagados (${pagados.length})</div></div>
      <div class="dato azul"><div class="dato-n">${dinero(ya)}</div><div class="dato-t">Ya apartado en sobres (${apartados.length})</div>
        <div class="barra-prog"><span style="width:${pct(ya, ya + falta)}%"></span></div></div>
      <div class="dato no"><div class="dato-n">${dinero(falta)}</div><div class="dato-t">Falta apartar (${sin.length})</div></div>`;

    const vis = todos.filter(([pid]) => st.filtro === 'todos' || (st.filtro === 'si' ? aparto(pid) : st.filtro === 'pag' ? liquidado(pid) : (!aparto(pid) && !liquidado(pid))));
    $('#sobres-conteo').textContent = `${vis.length} de ${todos.length} proveedores`;
    $('#sobres-lista').innerHTML = vis.length ? vis.map(([pid, p]) => {
      const t = Number(p.total) || 0, pagado = pagadoDe(pid), si = aparto(pid), liq = liquidado(pid), manual = !saldoCero(pid) && marcadoPagado(pid);
      return `
      <article class="pase gasto sobre ${liq ? 'si' : si ? 'ap' : 'no'}">
        <div>
          <div class="pase-nombre">${esc(p.nombre)} ${liq ? '<span class="etq si"><i class="fa-solid fa-circle-check"></i> Ya pagado</span>' : ''}</div>
          ${p.descripcion ? `<div class="pase-det">${esc(p.descripcion)}</div>` : ''}
          <div class="pase-meta">
            ${p.padrino ? `<span><i class="fa-solid fa-hand-holding-heart"></i> ${esc(p.padrino)}</span>` : ''}
            <span class="etq ${p.consigue === 'ellos' ? 'admin' : 'env'}">Lo consigue: ${p.consigue === 'ellos' ? 'Padrino' : 'Novios'}</span>
          </div>
        </div>
        <div class="gasto-total">${dinero(t)}</div>
        <div class="pase-det">Pagado: <b>${dinero(pagado)}</b> · ${liq ? '<b>Ya pagado</b>' : `Falta pagar: <b>${dinero(t - pagado)}</b>`}</div>
        <label class="sobre-check ${si || liq ? 'activo' : ''} ${liq ? 'pagado' : ''}" ${liq ? 'style="opacity:.85;cursor:default"' : ''}>
          <input type="checkbox" data-sobre="${esc(pid)}" ${si || liq ? 'checked' : ''} ${liq ? 'disabled' : ''}>
          <span><i class="fa-solid ${si || liq ? 'fa-envelope-circle-check' : 'fa-envelope'}"></i>
            ${liq ? 'Ya pagado' : si ? `Sobre apartado${st.sobres[pid]?.fecha ? ` · ${esc(fechaTxt(st.sobres[pid].fecha))}` : ''}<br><b>Se apartó: ${dinero(montoApartado(pid))}</b>` : 'Sobre sin apartar'}</span>
        </label>
        ${liq && !manual ? '' : `<button type="button" class="b ${manual ? 'b-sec' : 'b-pri'} sobre-pagar" data-pagar="${esc(pid)}" data-quitar="${manual ? '1' : ''}">
          <i class="fa-solid ${manual ? 'fa-rotate-left' : 'fa-circle-check'}"></i> ${manual ? 'Quitar «pagado»' : 'Marcar como pagado'}</button>`}
      </article>`;
    }).join('') : '<p class="vacio">No hay proveedores con ese filtro.</p>';
  }

  $('#sobres-lista').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pagar]'); if (!b) return;
    const pid = b.dataset.pagar, quitar = !!b.dataset.quitar;
    const nombre = st.proveedores[pid]?.nombre || 'este proveedor';
    if (!confirm(quitar ? `¿Quitar la marca de pagado a "${nombre}"?` : `¿Marcar "${nombre}" como pagado?`)) return;
    try {
      await update(ref(db, `gastos/sobres/${pid}`), quitar ? { pagado: null, fechaPagado: null } : { pagado: true, fechaPagado: hoy() });
      toast(quitar ? 'Marca quitada' : 'Marcado como pagado');
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });
  $('#sobres-lista').addEventListener('change', async (e) => {
    const c = e.target.closest('[data-sobre]'); if (!c) return;
    const pid = c.dataset.sobre;
    try {
      if (c.checked) await update(ref(db, `gastos/sobres/${pid}`), { apartado: true, fecha: hoy(), monto: faltaDe(pid) });
      else await update(ref(db, `gastos/sobres/${pid}`), { apartado: null, fecha: null, monto: null });
    } catch (err) { toast(`Error: ${err.code || err.message}`); c.checked = !c.checked; }
  });
  $('#sobres-filtros').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sf]'); if (!b) return;
    st.filtro = b.dataset.sf;
    document.querySelectorAll('#sobres-filtros .chip').forEach((x) => x.classList.toggle('activo', x === b));
    pintar();
  });
  $('#gastos-sub').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gsub]'); if (!b) return;
    st.sub = b.dataset.gsub;
    document.querySelectorAll('#gastos-sub .chip').forEach((x) => x.classList.toggle('activo', x === b));
    $('#gastos-sub-prov').hidden = st.sub !== 'prov';
    $('#gastos-sub-sobres').hidden = st.sub !== 'sobres';
  });

  const cargados = new Set();
  ['proveedores', 'pagos', 'sobres'].forEach((n) => {
    onValue(ref(db, `gastos/${n}`), (snap) => { st[n] = snap.val() || {}; cargados.add(n); if (cargados.size === 3) pintar(); });
  });
}
