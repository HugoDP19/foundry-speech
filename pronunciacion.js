
import "dotenv/config"

import * as sdk from "microsoft-cognitiveservices-speech-sdk"
import readline from "node:readline/promises"
import { spawn } from "node:child_process"

const { SPEECH_ENDPOINT, SPEECH_KEY, PA_LANGUAGE, MIC_DEVICE } = process.env

if (!SPEECH_ENDPOINT || !SPEECH_KEY) {
  console.error("Es necesario el endpoint y la clave, verifique .env")
  process.exit(1)
}

if (!MIC_DEVICE) {
  console.error("Debe definir el micrófono en .env")
  process.exit(1)
}

const FRUTAS = [
  "apple",
  "banana",
  "strawberry",
  "pineapple",
  "watermelon",
  "cherry",
  "orange",
  "grape"
]

const speechConfig = sdk.SpeechConfig.fromEndpoint(
  new URL(SPEECH_ENDPOINT), SPEECH_KEY
)

// Para esta ocasión se procesa en inglés
speechConfig.speechRecognitionLanguage = PA_LANGUAGE || "en-US"
speechConfig.setProperty(
  sdk.PropertyId.SpeechServiceConnection_InitialSilenceTimeoutMs,
  "10000"
)

function evaluarPalabra(palabra) {
  return new Promise((resolve, reject) => {

    // Formato PCM: 16 kHz, 16 bits, mono
    const pushStream = sdk.AudioInputStream.createPushStream(
      sdk.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1)
    )

    const audioConfig = sdk.AudioConfig.fromStreamInput(pushStream)
    const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig)

    // Configuración de evaluación de pronunciación
    const pronConfig = new sdk.PronunciationAssessmentConfig(
      palabra,
      sdk.PronunciationAssessmentGradingSystem.HundredMark,
      sdk.PronunciationAssessmentGranularity.Phoneme,
      true
    )

    pronConfig.applyTo(recognizer)

    // Captura de audio desde el micrófono
    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-loglevel", "error",
        "-f", "dshow",
        "-i", `audio=${MIC_DEVICE}`,
        "-af", "volume=3.0",
        "-ar", "16000",
        "-ac", "1",
        "-f", "s16le",
        "pipe:1"
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    )

    let terminado = false

    const cerrar = () => {
      if (terminado) return
      terminado = true

      ffmpeg.stdout.destroy()
      ffmpeg.kill()
      pushStream.close()
      recognizer.close()
    }

    const fallar = (error) => {
      if (terminado) return
      cerrar()
      reject(error)
    }

    ffmpeg.on("error", (error) => {
      fallar(
        error.code === "ENOENT"
          ? new Error("No se encontró FFmpeg")
          : error
      )
    })

    ffmpeg.on("close", (codigo) => {
      if (!terminado) {
        fallar(new Error(`FFmpeg terminó con código ${codigo}`))
      }
    })

    ffmpeg.stderr.on("data", (error) => {
      console.error(`FFmpeg: ${error.toString().trim()}`)
    })

    ffmpeg.stdout.once("data", () => {
      console.log("Habla ahora...")
    })

    ffmpeg.stdout.on("data", (data) => {
      if (!terminado) {
        pushStream.write(data)
      }
    })

    // Reconocimiento y evaluación de pronunciación
    recognizer.recognizeOnceAsync(
      (result) => {
        if (terminado) return

        let salida

        if (result.reason === sdk.ResultReason.RecognizedSpeech) {
          const pa = sdk.PronunciationAssessmentResult.fromResult(result)
          const detalle = pa.detailResult?.Words?.[0]

          salida = {
            ok: true,
            reconocido: result.text,
            pronunciacion: pa.pronunciationScore,
            precision: pa.accuracyScore,
            fluidez: pa.fluencyScore,
            completitud: pa.completenessScore,
            tipoError: detalle?.PronunciationAssessment?.ErrorType ?? "None",
            fonemas: (detalle?.Phonemes ?? []).map((p) => ({
              fonema: p.Phoneme,
              puntaje: p.PronunciationAssessment?.AccuracyScore
            }))
          }

        } else if (result.reason === sdk.ResultReason.NoMatch) {
          salida = {
            ok: false,
            motivo: "No se escuchó la voz"
          }

        } else {
          const detalle = sdk.CancellationDetails.fromResult(result)

          salida = {
            ok: false,
            motivo: detalle.errorDetails || "Reconocimiento cancelado"
          }
        }

        cerrar()
        resolve(salida)
      },
      (error) => {
        fallar(new Error(String(error)))
      }
    )
  })
}

function nivel(puntaje) {
  if (puntaje >= 80) return "Excelente"
  if (puntaje >= 60) return "Aceptable"
  return "Necesita práctica"
}

function mostrarResultado(palabra, r) {
  if (!r.ok) {
    console.log(r.motivo)
    return
  }

  console.log(`Reconocido: ${r.reconocido}`)
  console.log(`Pronunciación: ${r.pronunciacion}`)
  console.log(`Precisión: ${r.precision}`)
  console.log(`Fluidez: ${r.fluidez}`)
  console.log(`Completitud: ${r.completitud}`)

  if (r.tipoError !== "None") {
    console.log(`Tipo de error: ${r.tipoError}`)
  }

  if (r.fonemas.length > 0) {
    const detalleFonemas = r.fonemas
      .map(f => `${f.fonema}(${f.puntaje})`)
      .join(" ")

    console.log(`Fonemas: ${detalleFonemas}`)
  }

  console.log(`Nivel: ${nivel(r.pronunciacion)}`)
}

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })

  const resultados = []

  console.log("Evaluación de pronunciación en inglés")
  console.log(`Total de palabras: ${FRUTAS.length}`)

  try {
    for (const palabra of FRUTAS) {
      console.log(`\nPalabra: ${palabra}`)

      const respuesta = (
        await rl.question("[Enter] para grabar, [s] para saltar, [q] para salir: ")
      ).trim().toLowerCase()

      if (respuesta === "q") break
      if (respuesta === "s") continue

      try {
        const r = await evaluarPalabra(palabra)
        mostrarResultado(palabra, r)

        if (r.ok) {
          resultados.push({ palabra, ...r })
        }

      } catch (e) {
        console.error(e.message)
      }
    }
  } finally {
    rl.close()
  }

  if (resultados.length > 0) {
    console.log("\n*** RESUMEN ***")

    console.table(
      resultados.map((r) => ({
        palabra: r.palabra,
        pronunciacion: r.pronunciacion,
        precision: r.precision,
        nivel: nivel(r.pronunciacion)
      }))
    )
  }
}

main().catch(console.error)
