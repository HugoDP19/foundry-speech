import "dotenv/config"
import * as sdk from "microsoft-cognitiveservices-speech-sdk"

// Configuración del servicio, las credenciales permanecen en el servidor
export function configurar(traduccion = false, idioma = process.env.SPEECH_LANGUAGE || "en-US") {
  const { SPEECH_ENDPOINT, SPEECH_KEY } = process.env
  if (!SPEECH_ENDPOINT || !SPEECH_KEY) {
    throw new Error("Completa SPEECH_ENDPOINT y SPEECH_KEY del recurso Azure Speech en .env")
  }
  const endpoint = new URL(SPEECH_ENDPOINT)
  if (endpoint.protocol !== "https:" || endpoint.pathname.includes("openai")) {
    throw new Error("SPEECH_ENDPOINT debe ser el endpoint HTTPS de Speech, no el de Responses")
  }
  const config = traduccion
    ? sdk.SpeechTranslationConfig.fromEndpoint(endpoint, SPEECH_KEY)
    : sdk.SpeechConfig.fromEndpoint(endpoint, SPEECH_KEY)
  config.speechRecognitionLanguage = idioma
  if (traduccion) config.addTargetLanguage(idioma.startsWith("es") ? "en" : "es")
  return config
}

// Formato requerido por Azure: WAV PCM 16 kHz, 16 bits, sonido mono
export function validarWav(audio) {
  if (audio.length < 44 || audio.toString("ascii", 0, 4) !== "RIFF" ||
      audio.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Selecciona un archivo WAV válido")
  }
  let formato = false
  let datos = false
  for (let offset = 12; offset + 8 <= audio.length;) {
    const nombre = audio.toString("ascii", offset, offset + 4)
    const longitud = audio.readUInt32LE(offset + 4)
    const inicio = offset + 8
    if (inicio + longitud > audio.length) throw new Error("El archivo WAV está incompleto")
    if (nombre === "fmt ") {
      formato = longitud >= 16 && audio.readUInt16LE(inicio) === 1 &&
        audio.readUInt16LE(inicio + 2) === 1 && audio.readUInt32LE(inicio + 4) === 16000 &&
        audio.readUInt16LE(inicio + 14) === 16
    }
    if (nombre === "data") datos = longitud > 0 && longitud % 2 === 0
    offset = inicio + longitud + (longitud % 2)
  }
  if (!formato || !datos) throw new Error("Usa WAV PCM de 16 kHz, 16 bits y un canal (mono)")
}

export function generarWav(texto) {
  const config = configurar()
  config.speechSynthesisVoiceName = process.env.SPEECH_VOICE || "es-PE-CamilaNeural"
  config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Riff16Khz16BitMonoPcm
  return new Promise((resolve, reject) => {
    const synthesizer = new sdk.SpeechSynthesizer(config, null)
    let terminado = false
    const finalizar = (error, audio) => {
      if (terminado) return
      terminado = true
      clearTimeout(tiempo)
      synthesizer.close()
      error ? reject(error) : resolve(audio)
    }
    const tiempo = setTimeout(() => finalizar(new Error("Azure tardó demasiado en generar el audio")), 60000)
    synthesizer.speakTextAsync(texto, (result) => {
      if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) {
        finalizar(null, Buffer.from(result.audioData))
      } else finalizar(new Error(result.errorDetails || "No se pudo generar el audio"))
    }, (error) => finalizar(new Error(String(error))))
  })
}

export function reconocerWav(audio, modo, idioma, palabra = "") {
  validarWav(audio)
  const config = configurar(modo === "deteccion", modo === "pronunciacion" ? "en-US" : idioma)
  const audioConfig = sdk.AudioConfig.fromWavFileInput(audio)
  const recognizer = modo === "deteccion"
    ? new sdk.TranslationRecognizer(config, audioConfig)
    : new sdk.SpeechRecognizer(config, audioConfig)

  // Configuración de evaluación de pronunciación
  if (modo === "pronunciacion") {
    new sdk.PronunciationAssessmentConfig(palabra,
      sdk.PronunciationAssessmentGradingSystem.HundredMark,
      sdk.PronunciationAssessmentGranularity.Phoneme, true).applyTo(recognizer)
  }
  return new Promise((resolve, reject) => {
    const fragmentos = []
    const traducciones = []
    let terminado = false
    const finalizar = (error, resultado) => {
      if (terminado) return
      terminado = true
      clearTimeout(tiempo)
      recognizer.close()
      audioConfig.close()
      error ? reject(error) : resolve(resultado)
    }
    const tiempo = setTimeout(() => finalizar(new Error("Se agotó el tiempo de reconocimiento")), 120000)

    if (modo === "pronunciacion") {
      recognizer.recognizeOnceAsync((result) => {
        if (result.reason !== sdk.ResultReason.RecognizedSpeech) {
          finalizar(new Error(result.reason === sdk.ResultReason.NoMatch
            ? "No se reconoció voz. Inténtalo de nuevo."
            : sdk.CancellationDetails.fromResult(result).errorDetails || "Reconocimiento cancelado"))
          return
        }
        if (!/[\p{L}\p{N}]/u.test(result.text || "")) {
          finalizar(new Error("No se reconocieron palabras claras. Revisa el micrófono y vuelve a grabar la palabra o frase en inglés."))
          return
        }
        const pa = sdk.PronunciationAssessmentResult.fromResult(result)
        finalizar(null, { texto: result.text, pronunciacion: pa.pronunciationScore,
          precision: pa.accuracyScore, fluidez: pa.fluencyScore, completitud: pa.completenessScore })
      }, (error) => finalizar(new Error(String(error))))
      return
    }

    // Reconocimiento continuo para procesar todas las frases del archivo
    recognizer.recognized = (_sender, e) => {
      if (e.result.reason === sdk.ResultReason.RecognizedSpeech ||
          e.result.reason === sdk.ResultReason.TranslatedSpeech) {
        fragmentos.push(e.result.text)
        if (modo === "deteccion") traducciones.push(e.result.translations.get(idioma.startsWith("es") ? "en" : "es") || "")
      }
    }
    recognizer.canceled = (_sender, e) => {
      if (e.reason === sdk.CancellationReason.Error) finalizar(new Error(e.errorDetails || "Azure canceló el reconocimiento"))
    }
    recognizer.sessionStopped = () => {
      const texto = fragmentos.join(" ")
      if (!texto) return finalizar(new Error("No se reconoció voz en el audio"))
      const resultado = { texto }
      if (modo === "deteccion") {
        resultado.es = idioma.startsWith("es") ? texto : traducciones.join(" ")
        resultado.en = idioma.startsWith("en") ? texto : traducciones.join(" ")
      }
      finalizar(null, resultado)
    }
    recognizer.startContinuousRecognitionAsync(() => {}, (error) => finalizar(new Error(String(error))))
  })
}
