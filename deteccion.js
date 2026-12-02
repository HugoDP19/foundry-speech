import "dotenv/config"
import * as sdk from "microsoft-cognitiveservices-speech-sdk"
import readline from "node:readline"
import { spawn } from "node:child_process"

const { SPEECH_ENDPOINT, SPEECH_KEY, SPEECH_LANGUAGE, MIC_DEVICE } = process.env

if (!SPEECH_ENDPOINT || !SPEECH_KEY) {
  console.error("Es necesario el endpoint y la clave, verifique .env")
  process.exit(1)
}

if (!MIC_DEVICE) {
  console.error("Debe definir el input para el generador de ondas (micrófono)")
  process.exit(1)
}

//Configuración
const speechConfig = sdk.SpeechTranslationConfig.fromEndpoint(
  new URL(SPEECH_ENDPOINT), SPEECH_KEY
)

speechConfig.speechRecognitionLanguage = SPEECH_LANGUAGE || "es-ES"
const idiomaEspanol = speechConfig.speechRecognitionLanguage.startsWith("es")
speechConfig.addTargetLanguage(idiomaEspanol ? "en" : "es")
let detenido = false

// Formato requerido por Azure: WAV PCM 16 Khz, 16 bits, sonido mono
const pushStream = sdk.AudioInputStream.createPushStream(
  sdk.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1)
)
const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream);
const recognizer = new sdk.TranslationRecognizer(speechConfig, audioConfig)

// Detección de audio...
const ffmpeg = spawn(
  "ffmpeg",
  [
    "-loglevel", "error",
    "-f", "dshow",
    "-i", `audio=${MIC_DEVICE}`,
    "-ar", "16000",
    "-ac", "1",
    "-f", "s16le",
    "pipe:1"
  ],
  {stdio: ["ignore", "pipe", "pipe"] }
)

//Error en la 'tubería' canal de comunicación
ffmpeg.on("error", (error) => {
  if (error.code === 'ENOENT'){
    console.error('No se encontró FFmpeg, proceda a istalarlo con winget install...')
  }else{
    console.error('Error al iniciar FFmpeg, verifique versiones:', error.message)
  }
  detener(1)
})

//Error en el procesamiento
ffmpeg.stderr.on("data", (error) => {
  console.error(`FFmpeg detectó un error ${error.toString()}`)
})

//Proceso se ejecuta correctamente
ffmpeg.stdout.on("data", (data) => {
  if (!detenido) pushStream.write(data)
})

ffmpeg.on("close", (codigo) => {
  if (!detenido) {
    console.error(`FFmpeg terminó con código ${codigo}. Verifique MIC_DEVICE.`)
    detener(1)
  }
})

//Continuamos con "recognizer"
function detener(codigo = 0){
  if(detenido) return
  detenido = true

  console.log("\nDetenido...")
  ffmpeg.kill()
  pushStream.close()

  recognizer.stopContinuousRecognitionAsync(() => {
    recognizer.close()
    process.exit(codigo)
  }, () => {
    recognizer.close()
    process.exit(1)
  })
}

function limpiarLinea(){
  readline.clearLine(process.stdout, 0)
  readline.cursorTo(process.stdout, 0)
}

//Reconocimiento
recognizer.recognizing = (_sender, e) => {
  limpiarLinea()
  process.stdout.write(e.result.text)
}

//Identificado
recognizer.recognized = (_sender, e) => {
  if (e.result.reason === sdk.ResultReason.TranslatedSpeech){
    limpiarLinea()
    console.log(`ESPAÑOL: ${idiomaEspanol ? e.result.text : e.result.translations.get("es")}`)
    console.log(`INGLÉS: ${idiomaEspanol ? e.result.translations.get("en") : e.result.text}`)
  }
}

//Cancelar/
recognizer.canceled = (_sender, e) => {
  if (e.reason === sdk.CancellationReason.Error){
    console.error(`Error: ${e.errorDetails}`)
  }
  detener(e.reason === sdk.CancellationReason.Error ? 1 : 0)
}

//Streaming
recognizer.startContinuousRecognitionAsync( () => {
  console.log(`Escuchando (Idioma: ${speechConfig.speechRecognitionLanguage} ... habla ahora. Pulsa CTRL + C para deneter.)`)
}, (error) => {
  console.error(`Error al iniciear reconocimiento: ${error}`)
  ffmpeg.kill()
  recognizer.close()
  process.exit(1)
})

//Iniciar la detección del sonido
process.on("SIGINT", () => detener())
