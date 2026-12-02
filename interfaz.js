// Elementos de la interfaz
const buscar = (id) => document.getElementById(id)
const mensajes = buscar("mensajes")
const formulario = buscar("formulario")
const archivo = buscar("archivo")
const grabar = buscar("grabar")
const estado = buscar("estado")
const opciones = {
  generar: ["Texto a voz", "Escribe un mensaje y descarga su audio en WAV.", "Generar WAV"],
  leer: ["Audio a texto", "Sube un WAV o graba tu voz para transcribirlo.", "Transcribir WAV"],
  deteccion: ["Voz bilingüe", "Selecciona el idioma que hablas y recibe el texto en español e inglés.", "Traducir voz"],
  pronunciacion: ["Pronunciación", "Practica una palabra o frase en inglés y recibe tu evaluación.", "Evaluar pronunciación"]
}
let modo = "generar"
let ocupado = false
let grabacion = null
let recorder = null
let temporizador = null
let recursos = null
const urls = []
const bienvenidas = {
  generar: "¿Cómo suena lo que tienes en mente?\nEscribe abajo. Camila pone la voz.",
  leer: "Vamos a pasar tu audio a texto.\nSelecciona el idioma y sube un WAV o graba tu voz.",
  deteccion: "Una voz, dos idiomas.\nElige el idioma que vas a hablar. Al enviar el audio recibirás el texto en español e inglés.",
  pronunciacion: "Elige una fruta o escribe tu propia frase en inglés.\nPulsa Grabar voz, pronúnciala y detén la grabación. Puedes escucharte antes de enviar la evaluación."
}
let contextoMicrofono = null
let animacion = null
let previewUrl = null

buscar("fruta").addEventListener("change", () => {
  buscar("palabra").value = buscar("fruta").value === "personalizada" ? "" : buscar("fruta").value
  buscar("palabra").focus()
})
buscar("palabra").addEventListener("input", () => {
  const palabra = buscar("palabra").value.trim().toLowerCase()
  buscar("fruta").value = [...buscar("fruta").options].some((opcion) => opcion.value === palabra)
    ? palabra : "personalizada"
})

function mensaje(texto, tipo = "asistente") {
  const articulo = document.createElement("article")
  articulo.className = `mensaje ${tipo}`
  const contenido = document.createElement("div")
  const autor = document.createElement("span")
  autor.className = "autor"
  autor.textContent = tipo === "usuario" ? "TÚ" : "FOUNDRY SPEECH"
  const parrafo = document.createElement("p")
  parrafo.textContent = texto
  contenido.append(autor, parrafo)
  articulo.append(contenido)
  mensajes.append(articulo)
  mensajes.scrollTop = mensajes.scrollHeight
  return contenido
}

function bloquear(valor) {
  ocupado = valor
  formulario.querySelectorAll("input, select, textarea, button").forEach((elemento) => { elemento.disabled = valor })
  document.querySelectorAll("nav button").forEach((boton) => { boton.disabled = valor })
}

document.querySelectorAll("nav button").forEach((boton) => {
  boton.addEventListener("click", () => {
    if (ocupado) return
    modo = boton.dataset.modo
    buscar("bienvenida").textContent = bienvenidas[modo]
    document.querySelectorAll("nav button").forEach((otro) => {
      otro.classList.toggle("activo", otro === boton)
      otro.setAttribute("aria-pressed", String(otro === boton))
    })
    buscar("titulo").textContent = opciones[modo][0]
    buscar("descripcion").textContent = opciones[modo][1]
    buscar("enviar").textContent = opciones[modo][2]
    buscar("opciones-audio").hidden = modo === "generar"
    buscar("texto").hidden = modo !== "generar"
    buscar("campo-palabra").hidden = modo !== "pronunciacion"
    buscar("campo-fruta").hidden = modo !== "pronunciacion"
    buscar("grabacion-preview").hidden = modo === "generar" || !previewUrl
    buscar("campo-idioma").hidden = modo === "pronunciacion"
    grabar.hidden = modo === "generar"
    buscar("ayuda").textContent = modo === "generar" ? "Camila · Español (Perú) · WAV" : "WAV PCM · 16 kHz · 16 bits · mono"
    estado.textContent = ""
  })
})

archivo.addEventListener("change", () => {
  grabacion = null
  limpiarPreview()
  buscar("nombre-archivo").textContent = archivo.files[0]?.name || "Ningún archivo seleccionado"
})

// Convertir la grabación del navegador al formato WAV que requiere Azure
async function convertirWav(blob) {
  const contexto = new AudioContext()
  let audio
  try { audio = await contexto.decodeAudioData(await blob.arrayBuffer()) }
  finally { await contexto.close() }
  const offline = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000)
  const fuente = offline.createBufferSource()
  fuente.buffer = audio
  fuente.connect(offline.destination)
  fuente.start()
  const datos = (await offline.startRendering()).getChannelData(0)
  const buffer = new ArrayBuffer(44 + datos.length * 2)
  const vista = new DataView(buffer)
  const escribir = (offset, texto) => {
    for (let i = 0; i < texto.length; i++) vista.setUint8(offset + i, texto.charCodeAt(i))
  }
  escribir(0, "RIFF")
  vista.setUint32(4, buffer.byteLength - 8, true)
  escribir(8, "WAVE")
  escribir(12, "fmt ")
  vista.setUint32(16, 16, true)
  vista.setUint16(20, 1, true)
  vista.setUint16(22, 1, true)
  vista.setUint32(24, 16000, true)
  vista.setUint32(28, 32000, true)
  vista.setUint16(32, 2, true)
  vista.setUint16(34, 16, true)
  escribir(36, "data")
  vista.setUint32(40, datos.length * 2, true)
  datos.forEach((dato, i) => {
    const valor = Math.max(-1, Math.min(1, dato))
    vista.setInt16(44 + i * 2, valor * (valor < 0 ? 32768 : 32767), true)
  })
  return new Blob([buffer], { type: "audio/wav" })
}

function limpiarPreview() {
  const preview = buscar("grabacion-preview")
  preview.pause()
  preview.removeAttribute("src")
  preview.load()
  preview.hidden = true
  if (previewUrl) URL.revokeObjectURL(previewUrl)
  previewUrl = null
}

// Mostrar el sonido real del micrófono, sin confundir ruido con voz reconocida
async function mostrarNivel() {
  contextoMicrofono = new AudioContext()
  await contextoMicrofono.resume()
  const fuente = contextoMicrofono.createMediaStreamSource(recursos)
  const analizador = contextoMicrofono.createAnalyser()
  analizador.fftSize = 2048
  fuente.connect(analizador)
  const datos = new Float32Array(analizador.fftSize)
  const canvas = buscar("grabacion-onda")
  const dibujo = canvas.getContext("2d")
  const inicio = performance.now()
  let ultimoSonido = inicio
  buscar("grabacion-panel").hidden = false
  buscar("grabacion-microfono").textContent = recursos.getAudioTracks()[0]?.label || "Micrófono del navegador"
  const actualizar = () => {
    analizador.getFloatTimeDomainData(datos)
    const rms = Math.sqrt(datos.reduce((total, valor) => total + valor * valor, 0) / datos.length)
    const ahora = performance.now()
    if (rms > 0.008) ultimoSonido = ahora
    const segundos = Math.floor((ahora - inicio) / 1000)
    buscar("grabacion-tiempo").textContent = `${String(Math.floor(segundos / 60)).padStart(2, "0")}:${String(segundos % 60).padStart(2, "0")}`
    const texto = rms > 0.008 ? "Se recibe sonido" : ahora - ultimoSonido > 3000
      ? "No llega sonido. Revisa el micrófono o acércate para hablar." : "Esperando sonido…"
    if (buscar("grabacion-nivel").textContent !== texto) buscar("grabacion-nivel").textContent = texto
    dibujo.clearRect(0, 0, canvas.width, canvas.height)
    dibujo.strokeStyle = "#d5ed95"
    dibujo.lineWidth = 2
    dibujo.beginPath()
    for (let i = 0; i < datos.length; i++) {
      const x = i * canvas.width / (datos.length - 1)
      const y = canvas.height / 2 + Math.max(-1, Math.min(1, datos[i] * 3)) * 28
      if (i === 0) dibujo.moveTo(x, y)
      else dibujo.lineTo(x, y)
    }
    dibujo.stroke()
    animacion = requestAnimationFrame(actualizar)
  }
  actualizar()
}

function liberarMicrofono() {
  clearTimeout(temporizador)
  cancelAnimationFrame(animacion)
  animacion = null
  contextoMicrofono?.close().catch(() => {})
  contextoMicrofono = null
  buscar("grabacion-panel").hidden = true
  recursos?.getTracks().forEach((track) => track.stop())
  recursos = null
  recorder = null
  grabar.textContent = "Grabar voz"
}

grabar.addEventListener("click", async () => {
  if (recorder?.state === "recording") {
    grabar.disabled = true
    recorder.stop()
    return
  }
  if (modo === "pronunciacion" && !buscar("palabra").value.trim()) {
    estado.textContent = "Elige una fruta o escribe primero la palabra o frase que vas a pronunciar."
    buscar("palabra").focus()
    return
  }
  bloquear(true)
  limpiarPreview()
  grabacion = null
  archivo.value = ""
  buscar("nombre-archivo").textContent = "Ningún archivo seleccionado"
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error("Abre la interfaz en localhost con un navegador que permita grabar audio")
    }
    recursos = await navigator.mediaDevices.getUserMedia({ audio: true })
    await mostrarNivel()
    recorder = new MediaRecorder(recursos)
    const partes = []
    recorder.ondataavailable = (e) => { if (e.data.size) partes.push(e.data) }
    recorder.onstop = async () => {
      const tipo = recorder?.mimeType || partes[0]?.type
      liberarMicrofono()
      estado.textContent = "Preparando WAV…"
      try {
        grabacion = await convertirWav(new Blob(partes, { type: tipo }))
        previewUrl = URL.createObjectURL(grabacion)
        buscar("grabacion-preview").src = previewUrl
        buscar("grabacion-preview").hidden = false
        buscar("nombre-archivo").textContent = "Grabación lista · WAV"
        estado.textContent = "Grabación lista. Escúchala y, si se oye bien, envíala."
      } catch (error) {
        estado.textContent = "No se pudo preparar la grabación."
        mensaje(error.name === "EncodingError"
          ? "No se pudo leer el audio grabado. Graba de nuevo durante unos segundos; si vuelve a ocurrir, prueba con Chrome o Edge."
          : error.message, "error")
      } finally { bloquear(false) }
    }
    recorder.onerror = () => {
      if (recorder) recorder.onstop = null
      liberarMicrofono()
      bloquear(false)
      estado.textContent = "La grabación falló. Vuelve a intentarlo."
    }
    recorder.start()
    grabar.disabled = false
    grabar.textContent = "Detener grabación"
    estado.textContent = modo === "pronunciacion"
      ? `Di en inglés: «${buscar("palabra").value.trim()}». Detén la grabación cuando termines.`
      : "Habla ahora. Se detendrá automáticamente a los 60 segundos."
    temporizador = setTimeout(() => {
      if (recorder?.state === "recording") { grabar.disabled = true; recorder.stop() }
    }, 60000)
  } catch (error) {
    liberarMicrofono()
    bloquear(false)
    estado.textContent = "No se pudo acceder al micrófono."
    mensaje(error.name === "NotAllowedError" ? "Permite el acceso al micrófono en tu navegador." : error.message, "error")
  }
})

// Validar la respuesta antes de leer JSON, incluso si falla el servidor
async function leerRespuesta(respuesta) {
  const contenido = await respuesta.text()
  const orientacion = "Inicia el servidor con npm.cmd start y recarga http://localhost:3000."
  if (!contenido.trim()) {
    throw new Error(`El servidor devolvió una respuesta vacía (HTTP ${respuesta.status}). ${orientacion}`)
  }
  let datos
  try {
    datos = JSON.parse(contenido)
  } catch {
    throw new Error(`El servidor no devolvió JSON válido (HTTP ${respuesta.status}). ${orientacion}`)
  }
  if (!respuesta.ok) {
    throw new Error(typeof datos?.error === "string" ? datos.error : `No se pudo procesar la solicitud (HTTP ${respuesta.status})`)
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
    throw new Error("El servidor devolvió una respuesta inesperada. Recarga la página e inténtalo de nuevo.")
  }
  return datos
}

function explicarError(error) {
  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return "El servidor tardó demasiado en responder. Revisa la conexión y vuelve a intentarlo."
  }
  if (error instanceof TypeError) {
    return "No se pudo comunicar con el servidor. Ejecuta npm.cmd start, mantén la terminal abierta y recarga http://localhost:3000."
  }
  return error.message
}

// Enviar texto o audio al servidor sin exponer las credenciales
formulario.addEventListener("submit", async (e) => {
  e.preventDefault()
  if (ocupado) return
  const texto = buscar("texto").value.trim()
  const audio = grabacion || archivo.files[0]
  if (modo === "generar" && !texto) return buscar("texto").focus()
  if (modo !== "generar" && !audio) { estado.textContent = "Selecciona un WAV o graba tu voz primero."; return }
  if (audio && modo !== "generar" && audio.size > 10 * 1024 * 1024) { estado.textContent = "El audio debe pesar menos de 10 MB."; return }
  if (modo === "pronunciacion" && !buscar("palabra").value.trim()) return buscar("palabra").focus()
  bloquear(true)
  estado.textContent = "Procesando…"
  mensaje(modo === "generar" ? texto : `${opciones[modo][0]}: ${grabacion ? "Grabación de voz" : audio.name}`, "usuario")
  try {
    const parametros = new URLSearchParams({ idioma: buscar("idioma").value, palabra: buscar("palabra").value.trim() })
    const respuesta = await fetch(`/api/${modo}?${parametros}`, {
      method: "POST",
      headers: { "Content-Type": modo === "generar" ? "application/json" : "audio/wav" },
      body: modo === "generar" ? JSON.stringify({ texto }) : audio,
      signal: AbortSignal.timeout(130000)
    })
    if (!respuesta.ok) {
      await leerRespuesta(respuesta)
    }
    if (modo === "generar") {
      if (!respuesta.headers.get("Content-Type")?.includes("audio/wav")) {
        await leerRespuesta(respuesta)
        throw new Error("El servidor no devolvió el archivo WAV esperado.")
      }
      const wav = await respuesta.blob()
      if (wav.size < 44) throw new Error("El servidor devolvió un archivo WAV vacío o incompleto.")
      const url = URL.createObjectURL(wav)
      urls.push(url)
      const contenido = mensaje("Tu audio está listo. Escúchalo o descarga el archivo WAV.")
      const reproductor = document.createElement("audio")
      reproductor.controls = true
      reproductor.src = url
      const enlace = document.createElement("a")
      enlace.href = url
      enlace.download = "salida.wav"
      enlace.className = "descarga"
      enlace.textContent = "Descargar WAV"
      contenido.append(reproductor, enlace)
    } else {
      const r = await leerRespuesta(respuesta)
      if (typeof r.texto !== "string") throw new Error("El servidor no devolvió el texto reconocido.")
      if (modo === "deteccion") mensaje(`ESPAÑOL\n${r.es}\n\nENGLISH\n${r.en}`)
      else if (modo === "pronunciacion") {
        if (!/[\p{L}\p{N}]/u.test(r.texto)) throw new Error("No se reconocieron palabras claras. Escucha tu grabación y vuelve a intentarlo más cerca del micrófono.")
        mensaje(`Palabra o frase: ${buscar("palabra").value.trim()}\nReconocido: ${r.texto}\n\nPronunciación: ${r.pronunciacion}/100\nPrecisión: ${r.precision}/100\nFluidez: ${r.fluidez}/100\nCompletitud: ${r.completitud}/100`)
      }
      else mensaje(r.texto)
    }
    estado.textContent = "Listo."
    mensajes.scrollTop = mensajes.scrollHeight
  } catch (error) {
    mensaje(explicarError(error), "error")
    estado.textContent = "Revisa el mensaje e inténtalo de nuevo."
  } finally { bloquear(false) }
})

fetch("/api/config", { signal: AbortSignal.timeout(10000) }).then(leerRespuesta).then((config) => {
  buscar("configuracion").hidden = config.configurado
}).catch((error) => {
  buscar("configuracion").textContent = explicarError(error)
  buscar("configuracion").hidden = false
})

window.addEventListener("pagehide", () => {
  if (recorder) recorder.onstop = null
  liberarMicrofono()
  limpiarPreview()
  urls.forEach((url) => URL.revokeObjectURL(url))
})
