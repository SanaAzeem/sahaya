package com.arise.sahaya

import android.annotation.SuppressLint
import android.content.Context
import org.tensorflow.lite.task.audio.classifier.AudioClassifier
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Same rules as the web app (public/app.js):
 *  - only the "Screaming" sound counts
 *  - sounds quieter than LOUD_GATE (loudness %) are ignored
 *  - score >= MEDIUM  -> onMedium (start the cancel countdown)
 *  - score >= HIGH    -> onHigh   (alert instantly)
 *
 * Needs: RECORD_AUDIO permission already granted, and app/src/main/assets/yamnet.tflite
 *
 * onStatus is called about twice a second (loudness %, scream score 0..1) for the screen.
 * Set paused = true while a countdown, alert or cooldown is running.
 */
class ScreamDetector(
    private val context: Context,
    private val onStatus: (Int, Float) -> Unit,
    private val onMedium: (Float) -> Unit,
    private val onHigh: (Float) -> Unit
) {

    companion object {
        const val MODEL_FILE = "yamnet.tflite"
        const val SCREAM_LABEL = "Screaming"

        const val MEDIUM = 0.13f     // same as app.js
        const val HIGH = 0.60f       // same as app.js
        const val LOUD_GATE = 25     // same as app.js
    }

    @Volatile private var running = false
    @Volatile var paused = false

    private var worker: Thread? = null

    // same formula as loudnessPct() in app.js
    private fun loudnessPct(samples: FloatArray): Int {
        if (samples.isEmpty()) return 0
        var sum = 0.0
        for (s in samples) sum += (s * s).toDouble()
        val rms = sqrt(sum / samples.size)
        val db = 20.0 * log10(if (rms == 0.0) 1e-6 else rms)
        return Math.round(((db + 60.0) / 60.0) * 100.0).toInt().coerceIn(0, 100)
    }

    @SuppressLint("MissingPermission")
    fun start() {
        if (running) return
        running = true

        worker = Thread {
            var classifier: AudioClassifier? = null
            var record: android.media.AudioRecord? = null
            try {
                classifier = AudioClassifier.createFromFile(context, MODEL_FILE)
                val tensor = classifier.createInputTensorAudio()
                record = classifier.createAudioRecord()
                record.startRecording()

                val pauseMs = 500L     // check twice a second, like the web app

                while (running) {
                    Thread.sleep(pauseMs)
                    tensor.load(record)

                    val loud = loudnessPct(tensor.tensorBuffer.floatArray)
                    val results = classifier.classify(tensor)
                    val categories = results.firstOrNull()?.categories ?: emptyList()
                    val rawScream = categories
                        .firstOrNull { it.label == SCREAM_LABEL }?.score ?: 0f

                    val gated = loud >= LOUD_GATE
                    val score = if (gated) rawScream else 0f
                    onStatus(loud, score)

                    if (!paused && gated) {
                        if (score >= HIGH) onHigh(score)
                        else if (score >= MEDIUM) onMedium(score)
                    }
                }
            } catch (e: InterruptedException) {
                // stopped on purpose
            } catch (e: Exception) {
                android.util.Log.e("ScreamDetector", "Detector problem: " + e.message)
            } finally {
                try { record?.stop() } catch (e: Exception) {}
                try { record?.release() } catch (e: Exception) {}
                try { classifier?.close() } catch (e: Exception) {}
            }
        }
        worker?.start()
    }

    fun stop() {
        running = false
        worker?.interrupt()
        worker = null
    }
}
