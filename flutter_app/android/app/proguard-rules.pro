// ProGuard rules for Personal AI Agent release APK
-keepattributes *Annotation*
-keepclassmembers class * {
    @com.google.firebase.firestore.PropertyName <fields>;
    @com.google.firebase.firestore.PropertyName <methods>;
}
-keep class com.personalai.agent.CallingModule { *; }
-keep class com.personalai.agent.archer.** { *; }
