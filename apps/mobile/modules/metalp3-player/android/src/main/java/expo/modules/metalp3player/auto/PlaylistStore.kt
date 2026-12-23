package expo.modules.metalp3player.auto

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Native-side playlist cache populated by the JS layer. Playlists are owned
 * by JS (AsyncStorage), but the Android Auto browse tree needs synchronous
 * access — so JS pushes the playlist list to native after every mutation
 * via [MetalP3PlayerModule.setPlaylistsAsync], and we mirror it here in
 * SharedPreferences for AA's MediaLibraryService callback to read.
 *
 * When Android Auto adds tracks to an existing playlist directly, we update
 * the mirrored cache immediately and record the delta in a pending queue so
 * the JS layer merges it into AsyncStorage on next load or foreground.
 */
internal object PlaylistStore {

  private const val PREFS = "metalp3_playlists"
  private const val KEY = "playlists_v1"
  private const val KEY_PENDING_ADDITIONS = "pending_additions_v1"

  data class Entry(val id: String, val name: String, val trackIds: List<Long>)
  data class AddTracksResult(val playlistName: String, val addedCount: Int)
  data class PendingAddition(val playlistId: String, val trackIds: List<String>)

  @Synchronized
  fun write(context: Context, json: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit().putString(KEY, json).apply()
  }

  @Synchronized
  fun list(context: Context): List<Entry> {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(KEY, null) ?: return emptyList()
    return parse(raw)
  }

  fun byId(context: Context, id: String): Entry? = list(context).firstOrNull { it.id == id }

  /**
   * Append [trackIds] to an existing playlist (skipping duplicates) in the
   * mirrored cache and enqueue a pending delta for JS reconciliation.
   * Returns null if [playlistId] does not exist.
   */
  @Synchronized
  fun addTracks(context: Context, playlistId: String, trackIds: List<Long>): AddTracksResult? {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY, null) ?: return null
    val arr = try {
      JSONArray(raw)
    } catch (_: Throwable) {
      return null
    }

    var target: JSONObject? = null
    for (i in 0 until arr.length()) {
      val obj = arr.optJSONObject(i) ?: continue
      if (obj.optString("id") == playlistId) {
        target = obj
        break
      }
    }
    if (target == null) return null

    val playlistName = target.optString("name").takeIf { it.isNotBlank() } ?: return null
    val existingArr = target.optJSONArray("trackIds") ?: JSONArray()
    val seen = LinkedHashSet<String>(existingArr.length())
    for (i in 0 until existingArr.length()) {
      val id = existingArr.optString(i)
      if (id.isNotBlank()) seen.add(id)
    }

    val added = ArrayList<String>()
    for (trackId in trackIds) {
      val s = trackId.toString()
      if (seen.add(s)) {
        existingArr.put(s)
        added.add(s)
      }
    }

    if (added.isNotEmpty()) {
      target.put("trackIds", existingArr)
      target.put("updatedAt", System.currentTimeMillis())

      val pendingArr = try {
        JSONArray(prefs.getString(KEY_PENDING_ADDITIONS, "[]") ?: "[]")
      } catch (_: Throwable) {
        JSONArray()
      }
      pendingArr.put(
        JSONObject().apply {
          put("playlistId", playlistId)
          put("trackIds", JSONArray(added))
        },
      )

      prefs.edit()
        .putString(KEY, arr.toString())
        .putString(KEY_PENDING_ADDITIONS, pendingArr.toString())
        .apply()
    }

    return AddTracksResult(playlistName = playlistName, addedCount = added.size)
  }

  /**
   * Drain any playlist additions made natively (e.g. from Android Auto) so JS
   * can merge them into AsyncStorage.
   */
  @Synchronized
  fun consumePendingAdditions(context: Context): List<PendingAddition> {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_PENDING_ADDITIONS, null) ?: return emptyList()
    prefs.edit().remove(KEY_PENDING_ADDITIONS).apply()
    return try {
      val arr = JSONArray(raw)
      val out = ArrayList<PendingAddition>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val playlistId = obj.optString("playlistId").takeIf { it.isNotBlank() } ?: continue
        val tracksJson = obj.optJSONArray("trackIds") ?: continue
        val tracks = ArrayList<String>(tracksJson.length())
        for (j in 0 until tracksJson.length()) {
          val id = tracksJson.optString(j)
          if (id.isNotBlank()) tracks.add(id)
        }
        if (tracks.isNotEmpty()) {
          out += PendingAddition(playlistId = playlistId, trackIds = tracks)
        }
      }
      out
    } catch (_: Throwable) {
      emptyList()
    }
  }

  /**
   * Accepts the JSON array of playlists shaped like `playlist-store.ts`:
   *   [{ id, name, trackIds: ["123", "456", ...] }, ...]
   * trackIds are MediaStore audio IDs as strings (the same form the JS
   * library scan returns).
   */
  private fun parse(raw: String): List<Entry> = try {
    val arr = JSONArray(raw)
    val out = ArrayList<Entry>(arr.length())
    for (i in 0 until arr.length()) {
      val obj = arr.optJSONObject(i) ?: continue
      val id = obj.optString("id").takeIf { it.isNotBlank() } ?: continue
      val name = obj.optString("name").takeIf { it.isNotBlank() } ?: continue
      val tracksJson = obj.optJSONArray("trackIds") ?: continue
      val tracks = ArrayList<Long>(tracksJson.length())
      for (j in 0 until tracksJson.length()) {
        val s = tracksJson.optString(j) ?: continue
        s.toLongOrNull()?.let(tracks::add)
      }
      out += Entry(id, name, tracks)
    }
    out
  } catch (_: Throwable) {
    emptyList()
  }
}
