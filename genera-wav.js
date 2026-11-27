import "dotenv/config"
import * as sdk from "microsoft-cognitiveservices-speech-sdk"

// Lectura de .env
const { SPEECH_ENDPOINT, SPEECH_KEY, SPEECH_VOICE } = process.env

if (!SPEECH_ENDPOINT || !SPEECH_KEY) {
    console.error("Faltan definir parámetros de Foundry AI")
    process.exit(1)
}

// Creación (activación) del servicio
const speechConfig = sdk.SpeechConfig.fromEndpoint(
    new URL(SPEECH_ENDPOINT), SPEECH_KEY
)

speechConfig.speechSynthesisVoiceName = SPEECH_VOICE || "es-PE-CamilaNeural"

//Configuración previo a la generación
const audioConfig = sdk.AudioConfig.fromAudioFileOutput("salida.wav")
const synthesizer = new sdk.SpeechSynthesizer(speechConfig, audioConfig)

//Se generará en un archivo wav sonidos
const texto = `Le agradecemos la invitación para asistir al banquete de premios para su hija. 
Como padrino y madrina, estamos encantados de vernos incluidos en un evento tan feliz y planeamos encontrarnos en el auditorio de la escuela la noche decima de mayo a las siete en punto.
El participar con usted en eventos que honran los logros sobresalientes de Fulanita siempre ha sido un punto culminante para nosotros. Esperamos con ansiedad los eventos de la noche.`

//synthesizer.speakTextAsync(texto, () => {})

synthesizer.speakTextAsync(texto, (result) => {
    if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) {
        console.log("Audio generado, verifique salida.wav")
    } else {
        console.error("Error:", result.errorDetails)
    }
    synthesizer.close()
}, (error) => {
    console.error("Error en el servicio:", error)
    synthesizer.close()
})