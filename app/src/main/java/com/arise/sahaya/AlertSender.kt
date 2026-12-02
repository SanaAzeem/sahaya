package com.arise.sahaya

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** id = alert number from the server, telegram = "sent" or "failed: ...", audioKey = secret for the clip upload */
data class AlertResult(val id: Int, val telegram: String, val audioKey: String = "")

/**
 * Talks to the Sahaya server on Render.
 * The Telegram token stays on the server. The app only sends reason + location.
 *
 * IMPORTANT: call these functions from a background thread, never from the main thread.
 */
object AlertSender {

    private const val BASE_URL = "https://sahaya-arise.onrender.com"

    /** Wakes the free Render server (it sleeps after inactivity). Call when guarding starts. */
    fun wakeServer() {
        try {
            val c = URL("$BASE_URL/health").openConnection() as HttpURLConnection
            c.connectTimeout = 15000
            c.readTimeout = 60000
            c.requestMethod = "GET"
            c.responseCode
            c.disconnect()
        } catch (e: Exception) {
            // ignore, the alert call will try again anyway
        }
    }

    /**
     * Sends the alert. Tries up to 3 times.
     * Returns the server's answer (alert id + Telegram status), or null if it failed.
     */
    fun sendAlert(reason: String, lat: Double?, lon: Double?): AlertResult? {
        val body = JSONObject()
        body.put("reason", reason)
        body.put("lat", lat ?: JSONObject.NULL)
        body.put("lon", lon ?: JSONObject.NULL)

        repeat(3) { attempt ->
            val reply = post("/alert", body)
            if (reply != null) {
                try {
                    val j = JSONObject(reply)
                    val id = j.optInt("id", -1)
                    if (id > 0) return AlertResult(id, j.optString("telegram", "unknown"), j.optString("audioKey", ""))
                } catch (e: Exception) {
                    // bad reply, try again
                }
            }
            Thread.sleep(2000L * (attempt + 1))
        }
        return null
    }

    /** Live location update (call every 30 seconds after an alert). */
    fun sendLocation(id: Int, lat: Double, lon: Double): Boolean {
        val body = JSONObject()
        body.put("id", id)
        body.put("lat", lat)
        body.put("lon", lon)
        return post("/location", body) != null
    }

    /** Tells the server tracking is finished (user is safe, or time ran out). */
    fun stop(id: Int) {
        val body = JSONObject()
        body.put("id", id)
        post("/stop", body)
    }

    /**
     * Uploads the short sound clip for an alert. Needs the alert id and the secret key
     * from the /alert answer. Tries up to 3 times. Returns true if the server has the clip.
     */
    fun sendAudio(id: Int, key: String, file: java.io.File): Boolean {
        val bytes = try { file.readBytes() } catch (e: Exception) { return false }
        repeat(3) { attempt ->
            try {
                val c = URL("$BASE_URL/audio").openConnection() as HttpURLConnection
                c.requestMethod = "POST"
                c.connectTimeout = 15000
                c.readTimeout = 60000
                c.doOutput = true
                c.setRequestProperty("Content-Type", "audio/mp4")
                c.setRequestProperty("x-alert-id", id.toString())
                c.setRequestProperty("x-alert-key", key)
                c.setFixedLengthStreamingMode(bytes.size)
                c.outputStream.use { it.write(bytes) }
                val code = c.responseCode
                c.disconnect()
                if (code in 200..299 || code == 409) return true   // 409 = server already has it
                if (code == 400 || code == 403) return false        // retrying will not help
            } catch (e: Exception) {
                // network problem, try again
            }
            Thread.sleep(2000L * (attempt + 1))
        }
        return false
    }

    private fun post(path: String, json: JSONObject): String? {
        return try {
            val c = URL(BASE_URL + path).openConnection() as HttpURLConnection
            c.requestMethod = "POST"
            c.connectTimeout = 15000
            c.readTimeout = 60000          // first call can be slow if Render was asleep
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(json.toString().toByteArray(Charsets.UTF_8)) }
            val ok = c.responseCode in 200..299
            val text = if (ok) c.inputStream.bufferedReader().readText() else null
            c.disconnect()
            text
        } catch (e: Exception) {
            null
        }
    }
}
