# The plugin finds the Connect SDK's plugin-only web capture functions by reflection (WebEventLogger.kt), so an
# app that minifies keeps them: R8 removes a member nothing calls directly. An SDK without them (older than
# 11.1.39-beta) builds as before.
-keepclassmembers class com.acoustic.connect.android.connectmod.Connect {
    public boolean logWebClick(...);
    public boolean logWebGesture(...);
}
-keep class com.acoustic.connect.android.connectmod.model.ConnectWebTarget { public <init>(...); }
-dontwarn com.acoustic.connect.android.connectmod.model.ConnectWebTarget

# EOCore starts its services by reflection (Class.forName, then the no-argument constructor), and Connect Android 11.2.7 ships no
# consumer rules for them: without these constructors a minified app logs "EOCore Library Error" and sends nothing.
-keep class com.ibm.eo.service.ConfigService { public <init>(); }
-keep class com.ibm.eo.service.EnvironmentalDataService { public <init>(); }
-keep class com.ibm.eo.service.QueueService { public <init>(); }
# ConnectSdk.kt posts the queue through Tealeaf.flushAll, found by reflection.
-keep class com.tl.uic.Tealeaf { public static void flushAll(java.lang.Boolean); }
