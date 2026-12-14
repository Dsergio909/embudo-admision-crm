// Validación en el navegador (ayuda a la persona) y envío al webhook de n8n.
// La validación que manda es la del flujo 01_entrada: si algo pasa aquí y allá no, allá gana.

/* webhook-inicio */
// ?webhook=... solo puede apuntar a este mismo sitio o a este computador (127.0.0.1, localhost).
// Así un enlace armado no puede mandar los datos de la persona a otro servidor.
function webhookPermitido(parametro, porDefecto, paginaActual) {
  if (!parametro) return porDefecto;
  var url;
  try { url = new URL(parametro, paginaActual); } catch (e) { return porDefecto; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return porDefecto;
  var mismoSitio = url.origin === new URL(paginaActual).origin;
  var local = ['127.0.0.1', 'localhost', '[::1]'].indexOf(url.hostname) >= 0;
  return mismoSitio || local ? url.href : porDefecto;
}
/* webhook-fin */

(function () {
  'use strict';
  var form = document.getElementById('ficha');
  var resumen = document.getElementById('resumen-errores');
  var listaErrores = document.getElementById('lista-errores');
  var constancia = document.getElementById('constancia');
  var boton = document.getElementById('enviar');
  var estadoEnvio = document.getElementById('estado-envio');

  // Para otro servidor (la fase con cuentas reales) se cambia data-webhook en index.html.
  var parametro = new URLSearchParams(window.location.search).get('webhook');
  var webhook = webhookPermitido(parametro, form.getAttribute('data-webhook'), window.location.href);

  var MENSAJES = {
    nombres: 'Escribe tus nombres.',
    apellidos: 'Escribe tus apellidos.',
    correo: 'Escribe un correo con el formato nombre@dominio.com.',
    celular: 'Escribe un celular de Colombia de 10 dígitos que empiece por 3.',
    ciudad: 'Escribe la ciudad donde vives.',
    cohorte: 'Elige una cohorte.',
    situacion: 'Elige tu situación actual.',
    experiencia: 'Elige tu experiencia en comercio exterior.',
    financia: 'Di si una empresa paga el curso.',
    autoriza_datos: 'Sin esta autorización no podemos guardar tu solicitud.',
  };
  var ORDEN = ['nombres', 'apellidos', 'correo', 'celular', 'ciudad', 'cohorte', 'situacion', 'experiencia', 'financia', 'autoriza_datos'];
  var GRUPOS = { situacion: 'grupo-situacion', experiencia: 'grupo-experiencia', financia: 'grupo-financia', autoriza_datos: 'grupo-autoriza_datos' };

  function valor(nombre) {
    var campo = form.elements[nombre];
    if (!campo) return '';
    if (campo.type === 'checkbox') return campo.checked ? 'si' : '';
    if (typeof RadioNodeList !== 'undefined' && campo instanceof RadioNodeList) return campo.value || '';
    return String(campo.value || '').replace(/\s+/g, ' ').trim();
  }

  function celularValido(texto) {
    if (/[^0-9+()\s.-]/.test(texto)) return false;
    if ((texto.match(/\+/g) || []).length > 1) return false; // igual que el flujo: un solo «+»
    var d = texto.replace(/[^0-9]/g, '');
    var conMas = texto.indexOf('+') >= 0;
    if (conMas && (texto.replace(/\s/g, '').indexOf('+') !== 0 || d.length !== 12 || d.indexOf('57') !== 0)) return false;
    if (d.length === 12 && d.indexOf('57') === 0) d = d.slice(2);
    return d.length === 10 && d.charAt(0) === '3';
  }

  function revisar(nombre) {
    var v = valor(nombre);
    if (!v) return MENSAJES[nombre];
    if (nombre === 'correo' && !/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(v)) return MENSAJES.correo;
    if (nombre === 'correo' && v.indexOf('..') >= 0) return MENSAJES.correo;
    if (nombre === 'celular' && !celularValido(v)) return MENSAJES.celular;
    return null;
  }

  function contenedor(nombre) {
    if (GRUPOS[nombre]) return document.getElementById(GRUPOS[nombre]);
    return document.getElementById(nombre).parentNode;
  }

  function primerControl(nombre) {
    var campo = form.elements[nombre];
    if (typeof RadioNodeList !== 'undefined' && campo instanceof RadioNodeList) return campo[0];
    return campo;
  }

  function marcar(nombre, mensaje) {
    var caja = document.getElementById('error-' + nombre);
    var cont = contenedor(nombre);
    var control = primerControl(nombre);
    if (mensaje) {
      caja.textContent = mensaje;
      caja.classList.remove('oculto');
      cont.classList.add('con-error');
      if (control.setAttribute) control.setAttribute('aria-invalid', 'true');
    } else {
      caja.textContent = '';
      caja.classList.add('oculto');
      cont.classList.remove('con-error');
      if (control.removeAttribute) control.removeAttribute('aria-invalid');
    }
  }

  function mostrarResumen(errores) {
    listaErrores.innerHTML = '';
    errores.forEach(function (e) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      if (!primerControl(e.nombre).id) primerControl(e.nombre).id = 'control-' + e.nombre;
      a.href = '#' + primerControl(e.nombre).id;
      a.textContent = e.mensaje;
      a.addEventListener('click', function (ev) { ev.preventDefault(); primerControl(e.nombre).focus(); });
      li.appendChild(a);
      listaErrores.appendChild(li);
    });
    resumen.classList.toggle('oculto', errores.length === 0);
  }

  // Revisa cada campo cuando la persona sale de él, sin gritarle mientras escribe.
  ORDEN.forEach(function (nombre) {
    var campo = form.elements[nombre];
    var lista = typeof RadioNodeList !== 'undefined' && campo instanceof RadioNodeList ? Array.prototype.slice.call(campo) : [campo];
    lista.forEach(function (c) {
      c.addEventListener('change', function () { marcar(nombre, revisar(nombre)); });
      if (c.type !== 'radio' && c.type !== 'checkbox') c.addEventListener('blur', function () { if (valor(nombre)) marcar(nombre, revisar(nombre)); });
    });
  });

  function mostrarConstancia(tipo, titulo, filas, notas) {
    var clases = { ok: 'Recibida', revision: 'En revisión', mal: 'No registrada' };
    var html = '<h2><span class="estado ' + tipo + '">' + clases[tipo] + '</span> ' + escapar(titulo) + '</h2>';
    if (filas.length) {
      html += '<dl>' + filas.map(function (f) { return '<dt>' + escapar(f[0]) + '</dt><dd>' + escapar(f[1]) + '</dd>'; }).join('') + '</dl>';
    }
    if (notas.length) html += '<ul>' + notas.map(function (n) { return '<li>' + escapar(n) + '</li>'; }).join('') + '</ul>';
    constancia.innerHTML = html;
    constancia.classList.remove('oculto');
    constancia.focus();
  }

  function escapar(t) {
    return String(t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var errores = [];
    ORDEN.forEach(function (nombre) {
      var m = revisar(nombre);
      marcar(nombre, m);
      if (m) errores.push({ nombre: nombre, mensaje: m });
    });
    mostrarResumen(errores);
    if (errores.length) {
      resumen.focus();
      return;
    }
    var datos = {};
    ORDEN.forEach(function (nombre) { datos[nombre] = valor(nombre); });
    boton.disabled = true;
    estadoEnvio.textContent = 'Enviando…';
    fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) })
      .then(function (r) { return r.json().catch(function () { return { estado: 'error', mensajes: ['Respuesta no válida del servidor.'] }; }); })
      .then(function (r) {
        if (r.estado === 'recibida') {
          form.classList.add('oculto');
          mostrarConstancia('ok', r.duplicado ? 'Ya teníamos esta solicitud' : 'Solicitud recibida', [
            ['Número de solicitud', r.numero],
            ['Cohorte', datos.cohorte],
            ['Correo de confirmación', r.duplicado ? 'Ya se había enviado' : 'Enviado a ' + datos.correo.toLowerCase()],
          ], r.mensajes || []);
        } else if (r.estado === 'en_revision') {
          form.classList.add('oculto');
          mostrarConstancia('revision', 'Una persona revisará tu solicitud', [], r.mensajes || []);
        } else {
          mostrarConstancia('mal', 'No pudimos registrar la solicitud', [], r.mensajes || ['Intenta de nuevo en unos minutos.']);
        }
      })
      .catch(function () {
        mostrarConstancia('mal', 'No hubo conexión con el servidor', [], ['Tus datos siguen en el formulario. Intenta de nuevo en unos minutos.']);
      })
      .then(function () {
        boton.disabled = false;
        estadoEnvio.textContent = '';
      });
  });
})();
