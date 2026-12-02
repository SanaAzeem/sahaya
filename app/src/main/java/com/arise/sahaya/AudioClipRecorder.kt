package com.arise.sahaya

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import java.io.File

/**
 * Records one short sound clip (about 10 seconds) into a temporary file.
 * Only used AFTER an alert has been sent. Never records continuously.
 *
 * IMPORTANT: blocks for the whole recording, so call it from a background thread.
 */
object AudioClipRecorder {

    @Suppress("DEPRECATION")
    private fun newRecorder(context: Context): MediaRecorder =
        if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()

    /** Returns the .m4a file, or null if recording did not work. */
    fun record(context: Context, seconds: Int = 10): File? {
        val file = File(context.cacheDir, "sahaya-clip.m4a")
        if (file.exists()) file.delete()
        var recorder: MediaRecorder? = null
        try {
            val r = newRecorder(context)
            recorder = r
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioSamplingRate(16000)
            r.setAudioEncodingBitRate(32000)      // small file: about 40 KB for 10 s
            r.setOutputFile(file.absolutePath)
            r.prepare()
            r.start()
            Thread.sleep(seconds * 1000L)
            r.stop()
            if (file.length() > 1000) return file
        } catch (e: Exception) {
            // the microphone may be busy or blocked; the alert itself is already sent
        } finally {
            try { recorder?.release() } catch (e: Exception) {}
        }
        file.delete()
        return null
    }
}
