package expo.modules.nexuskeepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * A foreground service with nothing to do itself: while it runs, Android keeps the app's process (and the
 * JavaScript writing the catalog) alive and connected, the viewer gone to another app or the screen off.
 */
class KeepAliveService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val notification = notification(intent?.getStringExtra(TITLE) ?: "", intent?.getStringExtra(TEXT) ?: "")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    else startForeground(ID, notification)
    // Killed with the app: an import starts again from the app, never alone.
    return START_NOT_STICKY
  }

  /** Android 15 stops a data service after six hours a day: never a catalog's preparation, but let it go cleanly. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  private fun notification(title: String, text: String): Notification {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (manager.getNotificationChannel(CHANNEL) == null) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
      }
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    return builder
      .setContentTitle(title)
      .setContentText(text)
      .setSmallIcon(applicationInfo.icon)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(open)
      .build()
  }

  companion object {
    private const val ID = 4107
    private const val CHANNEL = "nexus-catalog"
    private const val TITLE = "title"
    private const val TEXT = "text"

    fun start(context: Context, title: String, text: String): Boolean {
      val intent = Intent(context, KeepAliveService::class.java).putExtra(TITLE, title).putExtra(TEXT, text)
      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        true
      } catch (error: Exception) {
        // Android 12+ refuses a foreground service started from the background: the work goes on as before.
        false
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, KeepAliveService::class.java))
    }
  }
}
