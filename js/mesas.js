/* Panel › Mesas: plano del salón, mesas y acomodo de invitados.
   Datos independientes de las invitaciones: /mesas, /acomodo y /salon en Firebase.
   /acomodo/{id}  { nombre, mesa, orden, fam? }   fam = id de la familia (/invitados) a la que pertenece la persona.
   Pestaña "Asignar por familias": solo las familias del menú Familias con estatus Asistirán, con sus personas; se eligen (familia completa o personas sueltas)
   y se tocan sobre una mesa; quien ya tiene mesa queda deshabilitado. */
import {
  ref, onValue, set, update, push,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const TIPOS = {
  rect: { nombre: 'Rectangular', plural: 'Rectangulares', cap: 12 },
  cuad: { nombre: 'Cuadrada', plural: 'Cuadradas', cap: 10 },
  red: { nombre: 'Redonda', plural: 'Redondas', cap: 10 },
};

export function iniciarMesas({ db, esc, toast }) {
  const $ = (s, r = document) => r.querySelector(s);
  const st = {
    mesas: {}, acomodo: {}, elementos: {}, mover: false, q: '', soloSinMesa: false, abierta: null, elem: null,
    invitados: {}, respuestas: {}, sub: 'plano', sel: new Set(), qf: '', soloSinMesaF: false,
  };
  const subs = [];
  const cargados = new Set();
  const NODOS = { mesas: 'mesas', acomodo: 'acomodo', elementos: 'salon/elementos' };

  Object.entries(NODOS).forEach(([clave, ruta]) => {
    subs.push(onValue(ref(db, ruta), (snap) => {
      st[clave] = snap.val() || {};
      cargados.add(clave);
      if (cargados.size === 3) { pintar(); ajustarCapacidades(); ajustarRect12(); sincronizar(); if (st.sub === 'asignar') pintarAsignar(); }
    }));
  });

  // Ajuste único: todas las mesas rectangulares y cuadradas pasan a 10 personas (las redondas ya son de 10).
  // Queda marcado en /salon/migraciones/capacidad10 para no volver a cambiar lo que ajustes a mano después.
  let migracion = null; // null = aún no se sabe; true/false = ya se hizo o no
  let migrando = false;
  subs.push(onValue(ref(db, 'salon/migraciones/capacidad10'), (snap) => { migracion = !!snap.val(); ajustarCapacidades(); ajustarRect12(); }));
  // Ajuste único: las mesas rectangulares (son dos) pasan a 12 lugares; no se toca a nadie ya sentado.
  let migracion12 = null;
  subs.push(onValue(ref(db, 'salon/migraciones/rect12'), (snap) => { migracion12 = !!snap.val(); ajustarRect12(); }));
  async function ajustarRect12() {
    if (migrando || migracion12 !== false || migracion !== true || cargados.size < 3) return;
    const cambios = { 'salon/migraciones/rect12': true };
    let n = 0;
    Object.entries(st.mesas).forEach(([mid, m]) => {
      if (m.tipo === 'rect' && Number(m.capacidad) !== 12) { cambios[`mesas/${mid}/capacidad`] = 12; n++; }
    });
    migrando = true;
    try {
      await update(ref(db), cambios);
      if (n) toast(`${n} mesas rectangulares ahora son de 12 lugares`);
    } catch (err) { migracion12 = null; toast(`Error: ${err.code || err.message}`); } finally { migrando = false; }
  }
  async function ajustarCapacidades() {
    if (migrando || migracion !== false || cargados.size < 3) return;
    const cambios = { 'salon/migraciones/capacidad10': true };
    let ajustadas = 0;
    Object.entries(st.mesas).forEach(([mid, m]) => {
      if ((m.tipo === 'rect' || m.tipo === 'cuad') && Number(m.capacidad) !== 10) { cambios[`mesas/${mid}/capacidad`] = 10; ajustadas++; }
    });
    migrando = true;
    try {
      await update(ref(db), cambios);
      if (ajustadas) {
        const pasadas = Object.entries(st.mesas).filter(([mid]) => invitadosDe(mid).length > 10).length;
        toast(`${ajustadas} mesas rectangulares y cuadradas ahora son de 10 personas${pasadas ? `. ${pasadas} tienen más de 10 y salen marcadas: reacomódalas` : ''}`);
      }
    } catch (err) { migracion = null; toast(`Error: ${err.code || err.message}`); } finally { migrando = false; }
  }

  // Familias y sus respuestas (para la pestaña "Asignar por familias")
  ['invitados', 'respuestas'].forEach((n) => {
    subs.push(onValue(ref(db, n), (snap) => {
      st[n] = snap.val() || {};
      if (cargados.size === 3) { sincronizar(); if (st.sub === 'asignar') pintarAsignar(); }
    }));
  });

  /* ---------- utilidades ---------- */
  const mesasOrdenadas = () => Object.entries(st.mesas).sort(([, a], [, b]) => (a.numero || 0) - (b.numero || 0));
  const invitadosDe = (mid) => Object.entries(st.acomodo)
    .filter(([, g]) => g.mesa === mid)
    .sort(([, a], [, b]) => (a.orden ?? 0) - (b.orden ?? 0) || String(a.nombre).localeCompare(b.nombre));
  const opcionesMesa = (actual) => `<option value="">Sin mesa</option>${mesasOrdenadas().map(([mid, m]) => {
    const n = invitadosDe(mid).length;
    return `<option value="${esc(mid)}" ${mid === actual ? 'selected' : ''}>Mesa ${esc(m.numero)} (${n}/${esc(m.capacidad)})</option>`;
  }).join('')}`;
  const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
  const r1 = (v) => Math.round(v * 10) / 10;

  /* ---------- sillas alrededor de la mesa ---------- */
  function puntosSillas(m) {
    const cap = Math.max(1, Number(m.capacidad) || 1);
    const pts = [];
    if (m.tipo === 'red') {
      for (let i = 0; i < cap; i++) {
        const a = (i / cap) * Math.PI * 2 - Math.PI / 2;
        pts.push([50 + Math.cos(a) * 64, 50 + Math.sin(a) * 64]);
      }
    } else if (m.tipo === 'rect') {
      const lado = Math.ceil(cap / 2);
      for (let i = 0; i < cap; i++) {
        const fila = i < lado ? 0 : 1;
        const j = fila ? i - lado : i;
        const total = fila ? cap - lado : lado;
        pts.push([((j + 0.5) / total) * 100, fila ? 132 : -32]);
      }
    } else {
      const porLado = [0, 0, 0, 0];
      for (let i = 0; i < cap; i++) porLado[i % 4] += 1;
      porLado.forEach((n, l) => {
        for (let k = 0; k < n; k++) {
          const t = ((k + 0.5) / n) * 100;
          pts.push([[t, -26], [126, t], [100 - t, 126], [-26, 100 - t]][l]);
        }
      });
    }
    return pts;
  }
  const sillas = (m, ocupadas) => puntosSillas(m).map(([x, y], i) => `<span class="silla ${i < ocupadas ? 'ocupada' : ''}" style="left:${x}%;top:${y}%"></span>`).join('');

  /* ---------- pintar ---------- */
  function pintar() {
    const mesas = mesasOrdenadas();
    const todos = Object.values(st.acomodo);
    const sentados = todos.filter((g) => g.mesa && st.mesas[g.mesa]).length;
    const capacidad = mesas.reduce((a, [, m]) => a + (Number(m.capacidad) || 0), 0);
    const conteo = { rect: 0, cuad: 0, red: 0 };
    mesas.forEach(([, m]) => { conteo[m.tipo] = (conteo[m.tipo] || 0) + 1; });

    $('#mesas-resumen').innerHTML = `
      <div class="dato"><div class="dato-n">${mesas.length}</div><div class="dato-t">Mesas</div></div>
      <div class="dato si"><div class="dato-n">${sentados}</div><div class="dato-t">Invitados con mesa</div></div>
      <div class="dato pend"><div class="dato-n">${todos.length - sentados}</div><div class="dato-t">Sin mesa</div></div>
      <div class="dato"><div class="dato-n">${capacidad}</div><div class="dato-t">Lugares en total</div></div>
      <div class="dato"><div class="dato-n">${Math.max(0, capacidad - sentados)}</div><div class="dato-t">Lugares libres</div></div>`;

    $('#mesas-tipos').innerHTML = `
      <table class="tabla tipos">
        <thead><tr><th>Tipo</th><th>Total</th></tr></thead>
        <tbody>
          ${Object.entries(TIPOS).map(([k, t]) => `<tr><td><span class="mini ${k}"></span> ${t.plural}</td><td>${conteo[k] || 0}</td></tr>`).join('')}
          <tr class="total"><td>Total mesas</td><td>${mesas.length}</td></tr>
        </tbody>
      </table>`;

    $('#salon').classList.toggle('moviendo', st.mover);
    if (!st.mover && cajaQuien) cajaQuien.hidden = true;

    $('#salon-elementos').innerHTML = Object.entries(st.elementos).map(([eid, e]) => `
      <div class="elem" data-elem="${esc(eid)}" role="button" tabindex="0"
        style="left:${Number(e.x) || 50}%;top:${Number(e.y) || 50}%;width:${Number(e.w) || 10}%;height:${Number(e.h) || 10}%;--elem-color:${esc(e.color || '#3f6fb5')}">
        <span class="elem-t">${esc(e.nombre)}</span>
        <span class="elem-tam" title="Arrastra para cambiar el tamaño"></span>
      </div>`).join('');

    $('#salon-mesas').innerHTML = mesas.map(([mid, m]) => {
      const n = invitadosDe(mid).length;
      const cap = Number(m.capacidad) || 0;
      const estado = n > cap ? 'llena-de-mas' : n === cap ? 'llena' : n === 0 ? 'vacia' : '';
      return `
        <button type="button" class="mesa ${esc(m.tipo)} ${m.girada ? 'girada' : ''} ${estado}" data-mesa="${esc(mid)}"
          style="left:${Number(m.x) || 50}%;top:${Number(m.y) || 50}%"
          aria-label="Mesa ${esc(m.numero)}, ${n} de ${cap} personas">
          <span class="mesa-cuerpo">
            ${sillas(m, n)}
            <span class="mesa-txt"><span class="mesa-num">${esc(m.numero)}</span><span class="mesa-oc">${n}/${cap}</span></span>
          </span>
        </button>`;
    }).join('');

    pintarLista();
    const sel = $('#form-acomodo-nuevo').mesa;
    sel.innerHTML = opcionesMesa(sel.value);
    if (st.abierta && $('#dlg-mesa').open) pintarMesaAbierta();
  }

  function pintarLista() {
    const q = st.q.trim().toLowerCase();
    const filas = Object.entries(st.acomodo)
      .filter(([, g]) => (!st.soloSinMesa || !g.mesa || !st.mesas[g.mesa]))
      .filter(([, g]) => !q || `${g.nombre} mesa ${st.mesas[g.mesa]?.numero ?? ''}`.toLowerCase().includes(q))
      .sort(([, a], [, b]) => (st.mesas[a.mesa]?.numero ?? 999) - (st.mesas[b.mesa]?.numero ?? 999)
        || (a.orden ?? 0) - (b.orden ?? 0));
    $('#acomodo-conteo').textContent = `${filas.length} ${filas.length === 1 ? 'invitado' : 'invitados'}`;
    $('#acomodo-lista').innerHTML = filas.length ? filas.map(([gid, g]) => `
      <div class="acomodo-fila">
        <input type="text" class="ac-nombre" data-gid="${esc(gid)}" value="${esc(g.nombre)}" maxlength="80" aria-label="Nombre">
        <select class="ac-mesa" data-gid="${esc(gid)}" aria-label="Mesa">${opcionesMesa(st.mesas[g.mesa] ? g.mesa : '')}</select>
        <button type="button" class="b b-sec b-ico ac-borrar" data-gid="${esc(gid)}" title="Eliminar invitado" aria-label="Eliminar invitado"><i class="fa-solid fa-trash"></i></button>
      </div>`).join('') : '<p class="vacio">No hay invitados con este filtro.</p>';
  }

  /* ---------- arrastrar mesas y elementos / cambiar tamaño ---------- */
  const salon = $('#salon');
  let arrastre = null;
  salon.addEventListener('pointerdown', (e) => {
    if (!st.mover) return;
    const tam = e.target.closest('.elem-tam');
    const pieza = e.target.closest('.mesa, .elem');
    if (!pieza) return;
    e.preventDefault();
    pieza.setPointerCapture(e.pointerId);
    const area = $('#salon-area').getBoundingClientRect();
    const caja = pieza.getBoundingClientRect();
    arrastre = {
      pieza,
      ruta: pieza.dataset.mesa ? `mesas/${pieza.dataset.mesa}` : `salon/elementos/${pieza.dataset.elem}`,
      modo: tam ? 'tam' : 'mover',
      area,
      // distancia del puntero al centro, para que la pieza no "brinque"
      dx: e.clientX - (caja.left + caja.width / 2),
      dy: e.clientY - (caja.top + caja.height / 2),
      x0: caja.left,
      y0: caja.top,
    };
    if (pieza.dataset.mesa && !tam) mostrarQuien(pieza.dataset.mesa);
  });

  // Recuadro fijo arriba con quién está sentado en la mesa que se está moviendo
  let cajaQuien = null;
  function mostrarQuien(mid) {
    const m = st.mesas[mid]; if (!m) return;
    const gente = invitadosDe(mid);
    if (!cajaQuien) { cajaQuien = document.createElement('div'); cajaQuien.className = 'mover-quien'; document.body.appendChild(cajaQuien); }
    const cap = Number(m.capacidad) || 0;
    cajaQuien.innerHTML = `<b>Mesa ${esc(m.numero)} · ${gente.length}/${cap}</b>` +
      (gente.length ? `<ol>${gente.map(([, g]) => `<li>${esc(g.nombre)}</li>`).join('')}</ol>` : '<p>Sin personas asignadas</p>');
    cajaQuien.hidden = false;
  }
  salon.addEventListener('pointermove', (e) => {
    if (!arrastre) return;
    const { area, pieza } = arrastre;
    if (arrastre.modo === 'tam') {
      const w = limitar(((e.clientX - arrastre.x0) / area.width) * 100, 3, 80);
      const h = limitar(((e.clientY - arrastre.y0) / area.height) * 100, 3, 80);
      const x = ((arrastre.x0 - area.left) / area.width) * 100 + w / 2;
      const y = ((arrastre.y0 - area.top) / area.height) * 100 + h / 2;
      Object.assign(pieza.style, { width: `${w}%`, height: `${h}%`, left: `${x}%`, top: `${y}%` });
      Object.assign(arrastre, { cambios: { w: r1(w), h: r1(h), x: r1(x), y: r1(y) } });
      return;
    }
    const x = limitar(((e.clientX - arrastre.dx - area.left) / area.width) * 100, 1, 99);
    const y = limitar(((e.clientY - arrastre.dy - area.top) / area.height) * 100, 1, 99);
    pieza.style.left = `${x}%`;
    pieza.style.top = `${y}%`;
    arrastre.cambios = { x: r1(x), y: r1(y) };
  });
  const soltar = async () => {
    if (!arrastre) return;
    const { ruta, cambios } = arrastre;
    arrastre = null;
    if (cambios) await update(ref(db, ruta), cambios);
  };
  salon.addEventListener('pointerup', soltar);
  salon.addEventListener('pointercancel', soltar);
  salon.addEventListener('click', (e) => {
    if (st.mover) return;
    const m = e.target.closest('.mesa');
    if (m) { abrirMesa(m.dataset.mesa); return; }
    const el = e.target.closest('.elem');
    if (el) abrirElemento(el.dataset.elem);
  });
  $('#btn-mover').addEventListener('click', () => {
    st.mover = !st.mover;
    $('#btn-mover').classList.toggle('activo', st.mover);
    $('#btn-mover').innerHTML = st.mover
      ? '<i class="fa-solid fa-check"></i> Listo'
      : '<i class="fa-solid fa-up-down-left-right"></i> Mover y acomodar';
    $('#salon').classList.toggle('moviendo', st.mover);
    if (!st.mover && cajaQuien) cajaQuien.hidden = true;
  });

  // Renumera las mesas en orden visual (en horizontal: fila por fila, de arriba a abajo y de derecha a izquierda).
  // Solo cambia el campo "numero": las personas siguen ligadas a la mesa (por id), así que ni su mesa ni su silla se mueven.
  $('#btn-renumerar').addEventListener('click', async () => {
    const todas = Object.entries(st.mesas).map(([id, m]) => ({ id, m, x: Number(m.x) || 0, y: Number(m.y) || 0 }));
    if (!todas.length) { toast('No hay mesas'); return; }
    // Las rectangulares van primero (1 y 2, de arriba a abajo); el resto sigue fila por fila.
    const rect = todas.filter((t) => t.m.tipo === 'rect').sort((a, b) => a.y - b.y || a.x - b.x);
    const lista = todas.filter((t) => t.m.tipo !== 'rect').sort((a, b) => a.y - b.y);
    const filas = []; let fila = null;
    lista.forEach((t) => { if (!fila || t.y - fila.y0 > 6) { fila = { y0: t.y, t: [] }; filas.push(fila); } fila.t.push(t); });
    const orden = [...rect, ...filas.flatMap((f) => f.t.sort((a, b) => b.x - a.x))];
    const cambios = {}; let n = 0;
    orden.forEach((t, i) => { if (Number(t.m.numero) !== i + 1) { cambios[`mesas/${t.id}/numero`] = i + 1; n++; } });
    if (!n) { toast('Las mesas ya están numeradas en orden'); return; }
    if (!confirm(`Se renumerarán ${orden.length} mesas del 1 al ${orden.length}: las rectangulares quedan como 1 y 2 y las demás van en horizontal: fila por fila, de arriba a abajo y de derecha a izquierda. Las personas no cambian de mesa ni de silla. ¿Continuar?`)) return;
    try { await update(ref(db), cambios); toast(`Listo: ${n} mesas con número nuevo`); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });


  /* ---------- compartir el plano como imagen ---------- */
  function dibujarPlano() {
    const W = 1600, H = 1000, cq = W / 100;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fbf9f5'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#b9ad9a'; g.lineWidth = 4; g.strokeRect(2, 2, W - 4, H - 4);
    const ax = W * 0.015, ay = H * 0.015, aw = W * 0.97, ah = H * 0.97;
    const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
    const mezcla = (hex) => {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); const v = m ? parseInt(m[1], 16) : 0x3f6fb5;
      const f = (n) => Math.round(n * 0.88 + 255 * 0.12);
      return `rgb(${f(v >> 16)},${f((v >> 8) & 255)},${f(v & 255)})`;
    };
    g.textAlign = 'center'; g.textBaseline = 'middle';
    Object.values(st.elementos).forEach((e) => {
      const w = ((Number(e.w) || 10) / 100) * aw, h = ((Number(e.h) || 10) / 100) * ah;
      const x = ax + ((Number(e.x) || 50) / 100) * aw - w / 2, y = ay + ((Number(e.y) || 50) / 100) * ah - h / 2;
      g.fillStyle = mezcla(e.color); rr(x, y, w, h, cq * 0.6); g.fill();
      g.fillStyle = '#fff'; g.font = `600 ${cq * 1.35}px sans-serif`;
      String(e.nombre || '').split(/\s+/).reduce((ls, pal) => {
        const u = ls[ls.length - 1];
        if (u && g.measureText(`${u} ${pal}`).width < w - cq) ls[ls.length - 1] = `${u} ${pal}`; else ls.push(pal);
        return ls;
      }, []).forEach((l, i, a) => g.fillText(l, x + w / 2, y + h / 2 + (i - (a.length - 1) / 2) * cq * 1.6));
    });
    Object.entries(st.mesas).forEach(([mid, m]) => {
      const n = invitadosDe(mid).length, cap = Number(m.capacidad) || 0;
      const bw = (m.tipo === 'rect' ? 12 : 4.6) * cq, bh = (m.tipo === 'rect' ? 3.6 : 4.6) * cq;
      const cx = ax + ((Number(m.x) || 50) / 100) * aw, cy = ay + ((Number(m.y) || 50) / 100) * ah;
      g.save(); g.translate(cx, cy); if (m.girada) g.rotate(Math.PI / 2);
      puntosSillas(m).forEach(([px, py], i) => {
        g.beginPath(); g.arc(-bw / 2 + (px / 100) * bw, -bh / 2 + (py / 100) * bh, cq * 0.5, 0, Math.PI * 2);
        g.fillStyle = i < n ? '#1f3557' : '#fff'; g.fill();
        g.lineWidth = 2; g.strokeStyle = i < n ? '#1f3557' : '#c9bfae'; g.stroke();
      });
      g.fillStyle = n > cap ? '#f8e6e4' : n === cap ? '#e5f4e9' : '#fff';
      g.strokeStyle = n > cap ? '#b0473f' : n === cap ? '#2f8a4c' : '#b9ad9a'; g.lineWidth = 4;
      g.setLineDash(n === 0 ? [10, 6] : []);
      if (m.tipo === 'red') { g.beginPath(); g.arc(0, 0, bw / 2, 0, Math.PI * 2); } else rr(-bw / 2, -bh / 2, bw, bh, cq * 0.5);
      g.fill(); g.stroke(); g.setLineDash([]);
      if (m.girada) g.rotate(-Math.PI / 2);
      g.fillStyle = '#2b2a28'; g.font = `700 ${cq * 1.45}px sans-serif`; g.fillText(String(m.numero), 0, -cq * 0.45);
      g.fillStyle = '#77716b'; g.font = `${cq * 0.95}px sans-serif`; g.fillText(`${n}/${cap}`, 0, cq * 0.75);
      g.restore();
    });
    return c;
  }
  $('#compartir-plano').addEventListener('click', async () => {
    try {
      const lienzo = dibujarPlano();
      const blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/png'));
      if (!blob) throw new Error('no se pudo crear la imagen');
      const archivo = new File([blob], 'plano-mesas.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
        try { await navigator.share({ files: [archivo], title: 'Plano de mesas' }); } catch (err) { if (err.name !== 'AbortError') throw err; }
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'plano-mesas.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast('Plano descargado como imagen');
    } catch (err) { toast(`Error: ${err.message}`); }
  });

  /* ---------- nueva mesa / nuevo elemento ---------- */
  $('#btn-nueva-mesa').addEventListener('click', async () => {
    const tipo = $('#nueva-mesa-tipo').value;
    const numero = Math.max(0, ...Object.values(st.mesas).map((m) => Number(m.numero) || 0)) + 1;
    await set(push(ref(db, 'mesas')), { numero, tipo, capacidad: TIPOS[tipo].cap, x: 50, y: 50 });
    toast(`Mesa ${numero} agregada al centro del salón`);
  });
  $('#btn-nuevo-elem').addEventListener('click', async () => {
    const nombre = prompt('¿Qué quieres agregar al salón? (ej. Barra, DJ, Mesa de dulces)');
    if (!nombre || !nombre.trim()) return;
    await set(push(ref(db, 'salon/elementos')), { nombre: nombre.trim().slice(0, 40), x: 50, y: 50, w: 12, h: 10, color: '#3f6fb5' });
    toast(`"${nombre.trim()}" agregado al centro del salón`);
  });

  /* ---------- ventana de un elemento del salón ---------- */
  const dlgE = $('#dlg-elem');
  function abrirElemento(eid) {
    const e = st.elementos[eid];
    if (!e) return;
    st.elem = eid;
    const f = $('#form-elem');
    f.nombre.value = e.nombre || '';
    f.color.value = e.color || '#3f6fb5';
    dlgE.showModal();
  }
  $('#form-elem').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    await update(ref(db, `salon/elementos/${st.elem}`), { nombre: f.nombre.value.trim().slice(0, 40) || 'Sin nombre', color: f.color.value });
    dlgE.close();
  });
  $('#cerrar-elem').addEventListener('click', () => dlgE.close());
  $('#eliminar-elem').addEventListener('click', async () => {
    if (!confirm(`¿Quitar "${st.elementos[st.elem]?.nombre}" del salón?`)) return;
    await set(ref(db, `salon/elementos/${st.elem}`), null);
    dlgE.close();
  });

  /* ---------- ventana de una mesa ---------- */
  const dlg = $('#dlg-mesa');
  function abrirMesa(mid) {
    st.abierta = mid;
    pintarMesaAbierta();
    dlg.showModal();
  }
  function pintarMesaAbierta() {
    const m = st.mesas[st.abierta];
    if (!m) { dlg.close(); return; }
    const lista = invitadosDe(st.abierta);
    const f = $('#form-mesa');
    if (!f.contains(document.activeElement)) {
      f.numero.value = m.numero;
      f.tipo.value = m.tipo;
      f.capacidad.value = m.capacidad;
      f.girada.checked = !!m.girada;
    }
    $('#dlg-mesa-t').textContent = `Mesa ${m.numero} · ${lista.length}/${m.capacidad}`;
    $('#mesa-invitados').innerHTML = lista.length ? lista.map(([gid, g]) => `
      <div class="acomodo-fila">
        <input type="text" class="ac-nombre" data-gid="${esc(gid)}" value="${esc(g.nombre)}" maxlength="80" aria-label="Nombre">
        <select class="ac-mesa" data-gid="${esc(gid)}" aria-label="Cambiar de mesa">${opcionesMesa(st.abierta)}</select>
      </div>`).join('') : '<p class="vacio">Mesa vacía.</p>';
    const sinMesa = Object.entries(st.acomodo).filter(([, g]) => !g.mesa || !st.mesas[g.mesa]);
    $('#mesa-sin').innerHTML = `<option value="">Elegir invitado sin mesa…</option>${sinMesa
      .map(([gid, g]) => `<option value="${esc(gid)}">${esc(g.nombre)}</option>`).join('')}`;
    $('#mesa-sin').disabled = !sinMesa.length;
  }
  $('#cerrar-mesa').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => { st.abierta = null; });

  $('#form-mesa').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const actual = st.mesas[st.abierta];
    const numero = Number(f.numero.value) || actual.numero;
    const cambios = {
      [`mesas/${st.abierta}/numero`]: numero,
      [`mesas/${st.abierta}/tipo`]: f.tipo.value,
      [`mesas/${st.abierta}/capacidad`]: limitar(Number(f.capacidad.value) || 1, 1, 30),
      [`mesas/${st.abierta}/girada`]: f.girada.checked,
    };
    // Si el número ya lo tiene otra mesa, se intercambian (solo cambia el número; las personas no se mueven).
    const otra = Object.entries(st.mesas).find(([id, m]) => id !== st.abierta && Number(m.numero) === numero);
    if (otra && numero !== Number(actual.numero)) {
      if (!confirm(`La mesa ${numero} ya existe. ¿Intercambiar números? La mesa ${actual.numero} pasará a ser la ${numero} y la ${numero} pasará a ser la ${actual.numero}. Las personas no cambian de mesa ni de silla.`)) return;
      cambios[`mesas/${otra[0]}/numero`] = actual.numero;
    }
    await update(ref(db), cambios);
    toast('Mesa guardada');
  });
  $('#form-mesa').tipo.addEventListener('change', (e) => { $('#form-mesa').capacidad.value = TIPOS[e.target.value].cap; });

  $('#eliminar-mesa').addEventListener('click', async () => {
    const m = st.mesas[st.abierta];
    const lista = invitadosDe(st.abierta);
    if (!confirm(`¿Eliminar la mesa ${m.numero}? ${lista.length ? `Sus ${lista.length} invitados quedarán sin mesa.` : ''}`)) return;
    const cambios = { [`mesas/${st.abierta}`]: null };
    lista.forEach(([gid]) => { cambios[`acomodo/${gid}/mesa`] = ''; });
    await update(ref(db), cambios);
    dlg.close();
    toast('Mesa eliminada');
  });

  $('#mesa-sin').addEventListener('change', async (e) => {
    if (!e.target.value) return;
    await update(ref(db, `acomodo/${e.target.value}`), { mesa: st.abierta, orden: invitadosDe(st.abierta).length });
  });
  $('#form-mesa-nuevo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const campo = e.currentTarget.nombre;
    const nombre = campo.value.trim();
    if (!nombre) return;
    campo.value = '';
    campo.focus();
    await set(push(ref(db, 'acomodo')), { nombre, mesa: st.abierta, orden: invitadosDe(st.abierta).length });
  });

  /* ---------- cambios en la lista (renombrar / mover / borrar) ---------- */
  document.addEventListener('change', async (e) => {
    const gid = e.target.dataset?.gid;
    if (!gid || !st.acomodo[gid]) return;
    if (e.target.classList.contains('ac-mesa')) {
      const mesa = e.target.value;
      await update(ref(db, `acomodo/${gid}`), { mesa, orden: mesa ? invitadosDe(mesa).length : 0 });
      const m = st.mesas[mesa];
      if (m && invitadosDe(mesa).length > Number(m.capacidad)) toast(`Ojo: la mesa ${m.numero} ya pasó su capacidad`);
    } else if (e.target.classList.contains('ac-nombre')) {
      const nombre = e.target.value.trim();
      if (nombre && nombre !== st.acomodo[gid].nombre) await update(ref(db, `acomodo/${gid}`), { nombre });
    }
  });
  $('#acomodo-lista').addEventListener('click', async (e) => {
    const b = e.target.closest('.ac-borrar');
    if (!b) return;
    const g = st.acomodo[b.dataset.gid];
    if (confirm(`¿Eliminar a "${g.nombre}" de la lista de mesas?`)) await set(ref(db, `acomodo/${b.dataset.gid}`), null);
  });
  $('#form-acomodo-nuevo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const nombre = f.nombre.value.trim();
    if (!nombre) return;
    const mesa = f.mesa.value;
    f.nombre.value = '';
    f.nombre.focus();
    await set(push(ref(db, 'acomodo')), { nombre, mesa, orden: mesa ? invitadosDe(mesa).length : 0 });
    toast('Invitado agregado');
  });
  $('#acomodo-buscar').addEventListener('input', (e) => { st.q = e.target.value; pintarLista(); });
  $('#acomodo-sin-mesa').addEventListener('change', (e) => { st.soloSinMesa = e.target.checked; pintarLista(); });

  /* ================= ASIGNAR POR FAMILIAS ================= */
  const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  const listaDe = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
  // Nombres de las personas invitadas de una familia
  function miembrosDe(inv) {
    const l = listaDe(inv.lista).filter((p) => p && p.nombre && p.invitado !== false).map((p) => String(p.nombre).trim());
    return l.length ? l : String(inv.integrantes || '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  const habilitada = (inv) => String(inv.estado || 'Habilitado').toLowerCase() === 'habilitado';
  const mesaValida = (g) => !!(g.mesa && st.mesas[g.mesa]);

  // Vincula cada persona de las familias con su lugar en /acomodo (y crea las que falten) para poder asignarlas
  // Solo cuentan las familias del menú Familias con estatus "Asistirán" (que ya confirmaron que sí)
  const asistira = (iid, inv) => habilitada(inv) && st.respuestas[iid]?.asistencia === 'si';
  const familiasAsisten = () => Object.entries(st.invitados).filter(([iid, inv]) => asistira(iid, inv));

  let sincronizando = false; let sincOtraVez = false;
  // Mantiene /acomodo al día con las familias: agrega a quien se sume a una familia que asistirá, cambia el nombre
  // de quien se renombre y quita a quien se saque. Solo se vincula por nombre exacto (nunca "por parecido") y
  // respeta las mesas que ya estaban asignadas.
  async function sincronizar() {
    if (st.sub !== 'asignar' || cargados.size < 3 || !Object.keys(st.invitados).length) return; // solo al trabajar en "Asignar por familias"
    if (sincronizando) { sincOtraVez = true; return; }
    const cambios = {};
    // Vínculos "por parecido" de versiones anteriores (campo miembro): se deshacen, porque podían unir a dos personas distintas
    const A = {};
    Object.entries(st.acomodo).forEach(([gid, g]) => {
      if (g.miembro) { cambios[`acomodo/${gid}/fam`] = null; cambios[`acomodo/${gid}/miembro`] = null; A[gid] = { ...g, fam: undefined, miembro: undefined }; } else A[gid] = g;
    });
    const reclamados = new Set(Object.entries(A).filter(([, g]) => g.fam).map(([gid]) => gid));
    const ligada = {}; // "familia|nombre del integrante" -> id en /acomodo
    Object.entries(A).forEach(([gid, g]) => { if (g.fam) ligada[`${g.fam}|${norm(g.nombre)}`] = gid; });
    let nuevos = 0; let renombrados = 0; let quitados = 0;
    familiasAsisten().forEach(([iid, inv]) => {
      const nombres = miembrosDe(inv);
      const claves = new Set(nombres.map(norm));
      const faltan = [];
      nombres.forEach((nombre) => {
        if (ligada[`${iid}|${norm(nombre)}`]) return;
        // ¿ya estaba en la lista de mesas (sin familia) con el mismo nombre? se vincula en vez de duplicar y conserva su mesa
        const libre = Object.entries(A).find(([gid, g]) => !g.fam && !reclamados.has(gid) && norm(g.nombre) === norm(nombre));
        if (libre) { reclamados.add(libre[0]); cambios[`acomodo/${libre[0]}/fam`] = iid; ligada[`${iid}|${norm(nombre)}`] = libre[0]; return; }
        faltan.push(nombre);
      });
      // Personas de esta familia que ya no están en su lista de integrantes
      const sobran = Object.entries(A).filter(([, g]) => g.fam === iid && !claves.has(norm(g.nombre)));
      if (sobran.length === 1 && faltan.length === 1) { // un solo cambio de nombre: se conserva su mesa
        cambios[`acomodo/${sobran[0][0]}/nombre`] = faltan[0]; renombrados++;
        return;
      }
      sobran.forEach(([gid]) => { cambios[`acomodo/${gid}`] = null; quitados++; });
      faltan.forEach((nombre) => { cambios[`acomodo/${push(ref(db, 'acomodo')).key}`] = { nombre, mesa: '', orden: 0, fam: iid }; nuevos++; });
    });
    if (Object.keys(cambios).length) {
      sincronizando = true;
      try {
        await update(ref(db), cambios);
        if (nuevos || renombrados || quitados) toast(`Familias al día${nuevos ? `: +${nuevos}` : ''}${renombrados ? ` · ${renombrados} renombrados` : ''}${quitados ? ` · ${quitados} quitados` : ''}`);
      } catch (err) { toast(`Error: ${err.code || err.message}`); } finally { sincronizando = false; }
    }
    if (sincOtraVez) { sincOtraVez = false; sincronizar(); }
  }

  // Personas de /acomodo que no pertenecen a ninguna familia con estatus "Asistirán" (sobran para esta pantalla)
  function personasAjenas() {
    const validas = new Set();
    familiasAsisten().forEach(([iid, inv]) => {
      const claves = new Set(miembrosDe(inv).map(norm));
      Object.entries(st.acomodo).forEach(([gid, g]) => { if (g.fam === iid && !g.miembro && claves.has(norm(g.nombre))) validas.add(gid); });
    });
    return Object.entries(st.acomodo).filter(([gid]) => !validas.has(gid));
  }

  // Familias (solo las que asistirán) con sus personas y su estado de mesa
  function familias() {
    const porFam = {};
    Object.entries(st.acomodo).forEach(([gid, g]) => { if (g.fam) (porFam[g.fam] = porFam[g.fam] || []).push([gid, g]); });
    const lista = familiasAsisten().map(([iid, inv]) => {
      const nombres = miembrosDe(inv);
      const orden = new Map(nombres.map((n, i) => [norm(n), i]));
      const personas = (porFam[iid] || [])
        .filter(([, g]) => !g.miembro && orden.has(norm(g.nombre))) // solo quienes siguen en la familia, por nombre exacto
        .map(([gid, g]) => ({ gid, nombre: g.nombre, mesa: mesaValida(g) ? g.mesa : '' }))
        .sort((a, b) => (orden.get(norm(a.nombre)) ?? 99) - (orden.get(norm(b.nombre)) ?? 99));
      const r = st.respuestas[iid];
      return { id: iid, nombre: inv.nombre, num: Number(inv.familia) || 0, lugares: Number(inv.personas) || nombres.length, nombres: nombres.length, confirmados: Number(r?.confirmados) || 0, personas };
    }).sort((a, b) => (a.num || 999) - (b.num || 999) || String(a.nombre).localeCompare(b.nombre));
    return { lista };
  }

  const libresDe = (mid) => Math.max(0, (Number(st.mesas[mid].capacidad) || 0) - invitadosDe(mid).length);

  function figuraMesa(m, n) {
    return `<span class="mt-fig"><span class="mt-cuerpo ${esc(m.tipo)}">${puntosSillas(m).map(([x, y], i) => `<span class="mt-s ${i < n ? 'oc' : ''}" style="left:${x}%;top:${y}%"></span>`).join('')}<b>${esc(m.numero)}</b></span></span>`;
  }

  function pintarAsignar() {
    // limpiar selección de quien ya no existe o ya tiene mesa
    st.sel.forEach((gid) => { const g = st.acomodo[gid]; if (!g || mesaValida(g)) st.sel.delete(gid); });
    const { lista } = familias();
    const q = norm(st.qf);
    const visibles = lista.filter((f) => (!st.soloSinMesaF || f.personas.some((p) => !p.mesa))
      && (!q || norm(`${f.nombre} ${f.num} ${f.personas.map((p) => p.nombre).join(' ')}`).includes(q)));
    const sinMesaTotal = lista.reduce((a, f) => a + f.personas.filter((p) => !p.mesa).length, 0);
    const total = lista.reduce((a, f) => a + f.personas.length, 0);

    $('#as-resumen').textContent = `${sinMesaTotal} de ${total} personas por asignar · ${lista.length} ${lista.length === 1 ? 'familia' : 'familias'} que asistirán`;
    $('#as-sin').checked = st.soloSinMesaF;
    const ajenas = personasAjenas();
    $('#as-extra').hidden = !ajenas.length;
    $('#as-extra-t').textContent = `${ajenas.length} ${ajenas.length === 1 ? 'persona de la lista de mesas no pertenece' : 'personas de la lista de mesas no pertenecen'} a una familia con estatus Asistirán.`;

    const chip = (p) => `<button type="button" class="fm-p ${st.sel.has(p.gid) ? 'sel' : ''}" data-p="${esc(p.gid)}" ${p.mesa ? 'disabled' : ''} aria-pressed="${st.sel.has(p.gid)}">
        <span>${esc(p.nombre)}</span>${p.mesa ? `<small>Mesa ${esc(st.mesas[p.mesa].numero)}</small>` : ''}</button>`;
    $('#as-familias').innerHTML = visibles.length ? visibles.map((f) => {
      const libres = f.personas.filter((p) => !p.mesa);
      const todasSel = libres.length > 0 && libres.every((p) => st.sel.has(p.gid));
      const mesas = [...new Set(f.personas.filter((p) => p.mesa).map((p) => st.mesas[p.mesa].numero))];
      const estado = !f.personas.length ? 'Sin nombres' : !libres.length ? `Completa · mesa ${mesas.join(', ')}` : libres.length === f.personas.length ? `${libres.length} sin mesa` : `${libres.length} sin mesa · ya en mesa ${mesas.join(', ')}`;
      const faltan = f.lugares > f.nombres;
      const menos = f.confirmados > 0 && f.confirmados < f.nombres;
      return `<article class="fm ${!libres.length && f.personas.length ? 'ok' : ''} ${todasSel ? 'sel' : ''}">
        <button type="button" class="fm-cab" data-fam="${esc(f.id)}" ${libres.length ? '' : 'disabled'} aria-pressed="${todasSel}">
          <span class="fm-nom">${f.num ? `<i>${esc(f.num)}</i> ` : ''}${esc(f.nombre)}</span>
          <span class="fm-est">${esc(estado)}</span>
        </button>
        <div class="fm-per">${f.personas.map(chip).join('')}</div>
        ${menos ? `<p class="fm-aviso">Confirmaron ${f.confirmados} de ${f.nombres} personas: elige solo a quienes van.</p>` : ''}
        ${faltan ? `<p class="fm-aviso">Tiene ${f.lugares} lugares y solo ${f.nombres} nombres: agrega los que faltan en el menú Familias (Editar › Integrantes).</p>` : ''}
      </article>`;
    }).join('') : `<p class="vacio">${lista.length ? 'No hay familias con este filtro.' : 'Todavía no hay familias con estatus Asistirán. Confirma a las familias en el menú Familias (botón “Asistirá”) y aparecen aquí solas.'}</p>`;

    // barra de selección
    const n = st.sel.size;
    $('#as-barra').hidden = n === 0;
    $('#as-barra-t').textContent = `${n} ${n === 1 ? 'persona seleccionada' : 'personas seleccionadas'} — toca una mesa`;

    // mesas
    $('#as-mesas').innerHTML = mesasOrdenadas().map(([mid, m]) => {
      const oc = invitadosDe(mid).length; const cap = Number(m.capacidad) || 0; const libres = Math.max(0, cap - oc);
      const cabe = n > 0 && libres >= n; const noCabe = n > 0 && libres < n;
      return `<button type="button" class="mt ${cabe ? 'cabe' : ''} ${noCabe ? 'nocabe' : ''} ${oc >= cap ? 'llena' : ''}" data-mt="${esc(mid)}" aria-label="Mesa ${esc(m.numero)}, ${oc} de ${cap}">
        ${figuraMesa(m, oc)}
        <span class="mt-t"><b>Mesa ${esc(m.numero)}</b><small>${oc >= cap ? (oc > cap ? `Pasó por ${oc - cap}` : 'Completa') : `${oc}/${cap} · quedan ${libres}`}</small></span>
      </button>`;
    }).join('') || '<p class="vacio">Todavía no hay mesas. Agrégalas en la pestaña “Plano del salón”.</p>';
    if (dS.open) pintarSillas(); // el diálogo de sillas se mantiene al día
  }

  async function asignar(gids, mid, mostrarToast = true) {
    const base = invitadosDe(mid).length;
    const cambios = {};
    gids.forEach((gid, i) => { cambios[`acomodo/${gid}/mesa`] = mid; cambios[`acomodo/${gid}/orden`] = base + i; });
    await update(ref(db), cambios);
    if (mostrarToast) toast(`${gids.length} ${gids.length === 1 ? 'persona' : 'personas'} en la mesa ${st.mesas[mid].numero}`);
  }

  // Elegir personas / familias
  $('#as-familias').addEventListener('click', (e) => {
    const p = e.target.closest('[data-p]');
    if (p && !p.disabled) { const gid = p.dataset.p; if (st.sel.has(gid)) st.sel.delete(gid); else st.sel.add(gid); pintarAsignar(); return; }
    const f = e.target.closest('[data-fam]');
    if (f && !f.disabled) {
      const fam = familias().lista.find((x) => x.id === f.dataset.fam); if (!fam) return;
      const libres = fam.personas.filter((x) => !x.mesa);
      const todas = libres.every((x) => st.sel.has(x.gid));
      libres.forEach((x) => { if (todas) st.sel.delete(x.gid); else st.sel.add(x.gid); });
      pintarAsignar();
    }
  });
  $('#as-limpiar').addEventListener('click', () => { st.sel.clear(); pintarAsignar(); });
  $('#as-ir-mesas').addEventListener('click', () => $('#as-mesas-caja').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  $('#as-buscar').addEventListener('input', (e) => { st.qf = e.target.value; pintarAsignar(); });
  $('#as-sin').addEventListener('change', (e) => { st.soloSinMesaF = e.target.checked; pintarAsignar(); });
  // Quitar de la lista de mesas a quien no es de una familia que asistirá
  $('#as-extra-b').addEventListener('click', async () => {
    const ajenas = personasAjenas();
    if (!ajenas.length) return;
    const ejemplo = ajenas.slice(0, 6).map(([, g]) => g.nombre).join(', ');
    if (!confirm(`Se van a quitar ${ajenas.length} personas de la lista de mesas (y de su mesa): ${ejemplo}${ajenas.length > 6 ? '…' : ''}.\nSolo quedan las de las familias con estatus Asistirán. No se puede deshacer. ¿Continuar?`)) return;
    const cambios = {};
    ajenas.forEach(([gid]) => { cambios[`acomodo/${gid}`] = null; });
    try { await update(ref(db), cambios); st.sel.clear(); toast(`Listo: se quitaron ${ajenas.length} personas`); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  // Tocar una mesa: con selección, se asigna; sin selección, se ven sus sillas
  $('#as-mesas').addEventListener('click', async (e) => {
    const t = e.target.closest('[data-mt]'); if (!t) return;
    const mid = t.dataset.mt; const m = st.mesas[mid]; if (!m) return;
    if (!st.sel.size) { abrirSillas(mid); return; }
    let gids = [...st.sel].filter((gid) => st.acomodo[gid] && !mesaValida(st.acomodo[gid]));
    const libres = libresDe(mid);
    if (!libres) { toast(`La mesa ${m.numero} ya está completa`); return; }
    if (gids.length > libres) {
      if (!confirm(`A la mesa ${m.numero} solo le quedan ${libres} lugares y seleccionaste ${gids.length}. ¿Asignar a los primeros ${libres}? Los demás se quedan seleccionados para otra mesa.`)) return;
      gids = gids.slice(0, libres);
    }
    try {
      await asignar(gids, mid);
      gids.forEach((gid) => st.sel.delete(gid));
      pintarAsignar();
      if (!st.sel.size && window.matchMedia('(max-width: 899px)').matches) $('#as-familias').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  // Sillas de una mesa: quién está en cada silla y poder quitarlo
  const dS = document.createElement('dialog');
  dS.id = 'dlg-sillas';
  dS.innerHTML = '<h2 id="sl-t">Mesa</h2><div id="sl-lista" class="sl-lista"></div><div class="dlg-botones"><button type="button" class="b b-sec b-peligro" id="sl-vaciar"><i class="fa-solid fa-broom"></i> Vaciar mesa</button><button type="button" class="b b-sec" id="sl-editar"><i class="fa-solid fa-pen"></i> Editar mesa</button><button type="button" class="b b-pri" id="sl-cerrar">Cerrar</button></div>';
  document.body.appendChild(dS);
  let sillasMesa = null;
  function pintarSillas() {
    const m = st.mesas[sillasMesa];
    if (!m) { dS.close(); return; }
    const ocup = invitadosDe(sillasMesa); const cap = Number(m.capacidad) || 0;
    $('#sl-t', dS).textContent = `Mesa ${m.numero} · ${ocup.length}/${cap} (${TIPOS[m.tipo]?.nombre || ''})`;
    const filas = [];
    for (let i = 0; i < Math.max(cap, ocup.length); i++) {
      const o = ocup[i];
      filas.push(o ? `<div class="sl-fila"><span class="sl-n">${i + 1}</span><span class="sl-nom">${esc(o[1].nombre)}</span><button type="button" class="b b-sec b-ico" data-quitar="${esc(o[0])}" aria-label="Quitar de la mesa" title="Quitar de la mesa"><i class="fa-solid fa-xmark"></i></button></div>`
        : `<div class="sl-fila libre"><span class="sl-n">${i + 1}</span><span class="sl-nom">Silla libre</span></div>`);
    }
    $('#sl-lista', dS).innerHTML = filas.join('');
    $('#sl-vaciar', dS).hidden = !ocup.length;
  }
  function abrirSillas(mid) { sillasMesa = mid; pintarSillas(); dS.showModal(); document.activeElement?.blur?.(); }
  dS.addEventListener('click', async (e) => {
    if (e.target === dS || e.target.closest('#sl-cerrar')) { dS.close(); return; }
    if (e.target.closest('#sl-vaciar')) { await vaciar(invitadosDe(sillasMesa).map(([gid]) => gid), `¿Vaciar la mesa ${st.mesas[sillasMesa]?.numero}?`); return; }
    if (e.target.closest('#sl-editar')) { const mid = sillasMesa; dS.close(); abrirMesa(mid); return; }
    const q = e.target.closest('[data-quitar]');
    if (q) {
      const cambios = { [`acomodo/${q.dataset.quitar}/mesa`]: '', [`acomodo/${q.dataset.quitar}/orden`]: 0 };
      // las demás personas de la mesa se recorren para que no queden sillas vacías en medio
      invitadosDe(sillasMesa).filter(([gid]) => gid !== q.dataset.quitar).forEach(([gid], i) => { cambios[`acomodo/${gid}/orden`] = i; });
      try { await update(ref(db), cambios); toast('Quitado de la mesa'); } catch (err) { toast(`Error: ${err.code || err.message}`); }
    }
  });

  // Acomodo automático: familias completas en la misma mesa, llenando las mesas lo más justo posible
  $('#as-auto').addEventListener('click', async () => {
    const { lista } = familias();
    const grupos = lista.map((f) => f.personas.filter((p) => !p.mesa).map((p) => p.gid)).filter((g) => g.length);
    if (!grupos.length) { toast('No queda nadie por asignar'); return; }
    const libres = Object.fromEntries(mesasOrdenadas().map(([mid]) => [mid, libresDe(mid)]));
    const base = Object.fromEntries(Object.keys(libres).map((mid) => [mid, invitadosDe(mid).length]));
    const plan = {}; let sinLugar = 0; let familiasPartidas = 0;
    const poner = (gids, mid) => { gids.forEach((gid) => { plan[gid] = { mid, orden: base[mid]++ }; }); libres[mid] -= gids.length; };
    grupos.sort((a, b) => b.length - a.length).forEach((g) => {
      // mejor ajuste: la mesa donde quepa la familia entera y sobre menos
      let mejor = null;
      Object.entries(libres).forEach(([mid, l]) => { if (l >= g.length && (mejor === null || l < libres[mejor])) mejor = mid; });
      if (mejor) { poner(g, mejor); return; }
      // si no cabe entera en ninguna, se parte llenando primero las mesas con más lugares libres
      let resto = [...g]; let partida = false;
      while (resto.length) {
        const [mid, l] = Object.entries(libres).sort((a, b) => b[1] - a[1])[0] || [];
        if (!mid || l <= 0) { sinLugar += resto.length; break; }
        poner(resto.splice(0, l), mid); partida = true;
      }
      if (partida) familiasPartidas++;
    });
    const total = Object.keys(plan).length;
    if (!total) { toast('No hay lugares libres en las mesas'); return; }
    const completas = Object.entries(libres).filter(([mid, l]) => l === 0 && base[mid] > 0).length;
    if (!confirm(`Se van a acomodar ${total} personas (familias juntas en la misma mesa cuando caben).${familiasPartidas ? `\n${familiasPartidas} familia(s) no caben enteras en ninguna mesa y se repartirán.` : ''}${sinLugar ? `\nOjo: ${sinLugar} personas se quedan sin lugar porque faltan mesas.` : ''}\nNo se mueve a quienes ya tienen mesa. ¿Continuar?`)) return;
    const cambios = {};
    Object.entries(plan).forEach(([gid, { mid, orden }]) => { cambios[`acomodo/${gid}/mesa`] = mid; cambios[`acomodo/${gid}/orden`] = orden; });
    try { await update(ref(db), cambios); toast(`Listo: ${total} personas acomodadas · ${completas} mesas completas`); } catch (err) { toast(`Error: ${err.code || err.message}`); }
  });

  // Vaciar: solo se quita a la gente de sus mesas; ni las personas ni las mesas se borran
  async function vaciar(gids, texto) {
    if (!gids.length) { toast('No hay nadie en mesas'); return false; }
    if (!confirm(`${texto}\nSe quitará a ${gids.length} ${gids.length === 1 ? 'persona' : 'personas'} de su mesa. Las personas y las mesas no se borran, pero no se puede deshacer. ¿Continuar?`)) return false;
    const cambios = {};
    gids.forEach((gid) => { cambios[`acomodo/${gid}/mesa`] = ''; cambios[`acomodo/${gid}/orden`] = 0; });
    try { await update(ref(db), cambios); toast(`Listo: ${gids.length} ${gids.length === 1 ? 'persona sin mesa' : 'personas sin mesa'}`); return true; } catch (err) { toast(`Error: ${err.code || err.message}`); return false; }
  }
  $('#as-vaciar').addEventListener('click', async () => {
    const gids = Object.entries(st.acomodo).filter(([, g]) => mesaValida(g)).map(([gid]) => gid);
    if (await vaciar(gids, '¿Vaciar TODAS las mesas?')) st.sel.clear();
  });

  // Descargas para Excel (CSV con acentos): la lista de invitados de las familias que asistirán, con su mesa y su silla
  function filasInvitados() {
    const { lista } = familias();
    const filas = [];
    lista.forEach((f) => f.personas.forEach((p) => {
      const m = p.mesa ? st.mesas[p.mesa] : null;
      filas.push({
        num: f.num || '', familia: f.nombre, invitado: p.nombre,
        mesa: m ? m.numero : '', tipo: m ? (TIPOS[m.tipo]?.nombre || '') : '',
        silla: m ? invitadosDe(p.mesa).findIndex(([gid]) => gid === p.gid) + 1 : '',
      });
    }));
    return filas;
  }
  function bajarCSV(encabezado, filas, nombre) {
    const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const texto = [encabezado, ...filas].map((f) => f.map(celda).join(',')).join('\r\n');
    const blob = new Blob([`﻿${texto}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${nombre}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  const avisoDescarga = (filas) => toast(`Descargada: ${filas.length} invitados (${filas.filter((f) => f.mesa !== '').length} con mesa, ${filas.filter((f) => f.mesa === '').length} sin mesa)`);
  // Por familia: una fila por invitado, en el orden de las familias
  $('#as-descargar').addEventListener('click', () => {
    const filas = filasInvitados();
    if (!filas.length) { toast('Todavía no hay invitados para descargar'); return; }
    bajarCSV(['No. familia', 'Familia', 'Invitado', 'Mesa', 'Silla'], filas.map((f) => [f.num, f.familia, f.invitado, f.mesa === '' ? 'Sin mesa' : f.mesa, f.silla]), 'lista-invitados-por-familia');
    avisoDescarga(filas);
  });
  // Por mesa: agrupada por mesa y silla; quien no tiene mesa va al final
  $('#as-descargar-mesa').addEventListener('click', () => {
    const filas = filasInvitados();
    if (!filas.length) { toast('Todavía no hay invitados para descargar'); return; }
    const conMesa = filas.filter((f) => f.mesa !== '').sort((a, b) => a.mesa - b.mesa || a.silla - b.silla);
    const sinMesa = filas.filter((f) => f.mesa === '');
    bajarCSV(['Mesa', 'Tipo de mesa', 'Silla', 'Invitado', 'Familia', 'No. familia'],
      [...conMesa.map((f) => [f.mesa, f.tipo, f.silla, f.invitado, f.familia, f.num]), ...sinMesa.map((f) => ['Sin mesa', '', '', f.invitado, f.familia, f.num])], 'lista-invitados-por-mesa');
    avisoDescarga(filas);
  });

  // Pestañas dentro de Mesas
  $('#mesas-sub').addEventListener('click', (e) => {
    const b = e.target.closest('[data-msub]'); if (!b) return;
    st.sub = b.dataset.msub;
    document.querySelectorAll('#mesas-sub .chip').forEach((c) => c.classList.toggle('activo', c.dataset.msub === st.sub));
    $('#mesas-sub-plano').hidden = st.sub !== 'plano';
    $('#mesas-sub-asignar').hidden = st.sub !== 'asignar';
    if (st.sub === 'asignar') { sincronizar(); pintarAsignar(); }
  });

  /* ---------- exportar ---------- */
  // Tarjetas de mesa para imprimir (frente con el número y vuelta con el QR de fotos)
  $('#imprimir-tarjetas').addEventListener('click', () => {
    const nums = mesasOrdenadas().map(([, m]) => m.numero).filter(Boolean).join(',');
    window.open(`mesas-imprimir.html?n=${encodeURIComponent(nums || '1-25')}`, '_blank', 'noopener');
  });

  $('#exportar-mesas').addEventListener('click', () => {
    const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const filas = [['Mesa', 'Tipo', 'Capacidad', 'Invitado'].map(celda).join(',')];
    mesasOrdenadas().forEach(([mid, m]) => {
      const lista = invitadosDe(mid);
      if (!lista.length) filas.push([m.numero, TIPOS[m.tipo]?.nombre, m.capacidad, ''].map(celda).join(','));
      lista.forEach(([, g]) => filas.push([m.numero, TIPOS[m.tipo]?.nombre, m.capacidad, g.nombre].map(celda).join(',')));
    });
    Object.values(st.acomodo).filter((g) => !g.mesa || !st.mesas[g.mesa])
      .forEach((g) => filas.push(['Sin mesa', '', '', g.nombre].map(celda).join(',')));
    const blob = new Blob([`﻿${filas.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mesas-boda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  return () => subs.forEach((cancelar) => cancelar());
}
