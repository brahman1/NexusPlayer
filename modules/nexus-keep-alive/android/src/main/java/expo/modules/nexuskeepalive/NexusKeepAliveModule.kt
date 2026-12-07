package expo.modules.nexuskeepalive

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Keeps the app preparing the catalog while the viewer is in another app. Two things are needed:
 * - the foreground service, so Android keeps the process and its network;
 * - a headless JS task, because React Native stops `setTimeout` once the app is paused, unless such a
 *   task runs, and the import hands the thread back with timers. The JavaScript task (`NexusKeepAlive`)
 *   ends by itself when the work is over.
 */
class NexusKeepAliveModule : Module() {
  private var taskId: Int? = null
  private var listening = false

  override fun definition() = ModuleDefinition {
    Name("NexusKeepAlive")
    /** Starts the service, or updates its notification. False when Android refused (the app already in the background). */
    Function("start") { title: String, text: String ->
      val context = appContext.reactContext ?: return@Function false
      (context as? ReactContext)?.let { react -> UiThreadUtil.runOnUiThread { keepTimers(react) } }
      KeepAliveService.start(context, title, text)
    }
    Function("stop") {
      appContext.reactContext?.let { KeepAliveService.stop(it) }
      Unit
    }
  }

  private fun keepTimers(react: ReactContext) {
    if (taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(react)
    if (!listening) {
      listening = true
      tasks.addTaskEventListener(object : HeadlessJsTaskEventListener {
        override fun onHeadlessJsTaskStart(taskId: Int) = Unit
        override fun onHeadlessJsTaskFinish(taskId: Int) {
          if (taskId == this@NexusKeepAliveModule.taskId) this@NexusKeepAliveModule.taskId = null
        }
      })
    }
    taskId = try {
      tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    } catch (error: Exception) {
      null
    }
  }

  companion object {
    const val TASK = "NexusKeepAlive"
  }
}
