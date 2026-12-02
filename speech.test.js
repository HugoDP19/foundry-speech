import test from "node:test"
import assert from "node:assert/strict"
import { validarWav, configurar } from "./speech.js"

function wav() {
  const audio = Buffer.alloc(46)
  audio.write("RIFF", 0)
  audio.writeUInt32LE(38, 4)
  audio.write("WAVEfmt ", 8)
  audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20)
  audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(16000, 24)
  audio.writeUInt32LE(32000, 28)
  audio.writeUInt16LE(2, 32)
  audio.writeUInt16LE(16, 34)
  audio.write("data", 36)
  audio.writeUInt32LE(2, 40)
  return audio
}

test("acepta WAV PCM y rechaza archivos inválidos, truncados y estéreo", () => {
  assert.doesNotThrow(() => validarWav(wav()))
  assert.throws(() => validarWav(Buffer.from("no es audio")), /WAV válido/)
  assert.throws(() => validarWav(wav().subarray(0, 45)), /incompleto/)
  const estereo = wav()
  estereo.writeUInt16LE(2, 22)
  assert.throws(() => validarWav(estereo), /mono/)
})

test("traducción configura el idioma de origen y el destino opuesto", () => {
  const endpoint = process.env.SPEECH_ENDPOINT
  const key = process.env.SPEECH_KEY
  try {
    process.env.SPEECH_ENDPOINT = "https://example.cognitiveservices.azure.com/"
    process.env.SPEECH_KEY = "test"
    const ingles = configurar(true, "en-US")
    assert.equal(ingles.speechRecognitionLanguage, "en-US")
    assert.deepEqual(ingles.targetLanguages, ["es"])
    const espanol = configurar(true, "es-PE")
    assert.deepEqual(espanol.targetLanguages, ["en"])
    process.env.SPEECH_ENDPOINT = "https://example.com/openai/v1/responses"
    assert.throws(() => configurar(), /Responses/)
  } finally {
    if (endpoint === undefined) delete process.env.SPEECH_ENDPOINT
    else process.env.SPEECH_ENDPOINT = endpoint
    if (key === undefined) delete process.env.SPEECH_KEY
    else process.env.SPEECH_KEY = key
  }
})
