import "dotenv/config"
import http from "node:http"
import { readFile } from "node:fs/promises"
import { generarWav, reconocerWav, validarWav } from "./speech.js"

// Solo se publican los archivos de la interfaz
const archivos = {
  "/": ["pronunciacion.html", "text/html"],
  "/pronunciacion.html": ["pronunciacion.html", "text/html"],
  "/pronunciacion.css": ["pronunciacion.css", "text/css"],
  "/interfaz.js": ["interfaz.js", "text/javascript"]
}

function responder(res, estado, contenido, tipo = "application/json") {
  res.writeHead(estado, { "Content-Type": `${tipo}; charset=utf-8`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" })
  res.end(tipo === "application/json" ? JSON.stringify(contenido) : contenido)
}

async function leerCuerpo(req, limite) {
  const partes = []
  let total = 0
  for await (const parte of req) {
    total += parte.length
    if (total > limite) throw new Error("El archivo supera el límite de 10 MB o el texto es demasiado largo")
    partes.push(parte)
  }
  return Buffer.concat(partes)
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost")
    if (req.method === "GET" && archivos[url.pathname]) {
      const [archivo, tipo] = archivos[url.pathname]
      return responder(res, 200, await readFile(new URL(archivo, import.meta.url)), tipo)
    }
    if (req.method === "GET" && url.pathname === "/api/config") {
      return responder(res, 200, { configurado: Boolean(process.env.SPEECH_ENDPOINT && process.env.SPEECH_KEY) })
    }
    if (req.method !== "POST" || !["/api/generar", "/api/leer", "/api/deteccion", "/api/pronunciacion"].includes(url.pathname)) {
      return responder(res, 404, { error: "Ruta no encontrada" })
    }
    // Impedir llamadas desde otras páginas al servicio local
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      return responder(res, 403, { error: "Origen no permitido" })
    }
    if (url.pathname === "/api/generar") {
      const { texto } = JSON.parse((await leerCuerpo(req, 40000)).toString())
      const limite = Number(process.env.MAX_TEXT_LENGTH) || 5000
      if (typeof texto !== "string" || !texto.trim() || texto.length > limite) {
        return responder(res, 400, { error: `Escribe entre 1 y ${limite} caracteres` })
      }
      const audio = await generarWav(texto.trim())
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Disposition": 'attachment; filename="salida.wav"', "Cache-Control": "no-store" })
      return res.end(audio)
    }
    const idioma = url.searchParams.get("idioma") || "en-US"
    if (!["en-US", "es-PE", "es-ES"].includes(idioma)) return responder(res, 400, { error: "Idioma no permitido" })
    const palabra = url.searchParams.get("palabra") || ""
    if (url.pathname === "/api/pronunciacion" && (!palabra.trim() || palabra.length > 200)) {
      return responder(res, 400, { error: "Escribe la palabra o frase de referencia (máximo 200 caracteres)" })
    }
    const audio = await leerCuerpo(req, 10 * 1024 * 1024)
    validarWav(audio)
    const resultado = await reconocerWav(audio, url.pathname.slice(5), idioma, palabra)
    responder(res, 200, resultado)
  } catch (error) {
    responder(res, 400, { error: error.message || "No se pudo completar la operación" })
  }
})

server.listen(Number(process.env.PORT) || 3000, "127.0.0.1", () => {
  console.log(`Interfaz disponible en http://localhost:${process.env.PORT || 3000}`)
})
