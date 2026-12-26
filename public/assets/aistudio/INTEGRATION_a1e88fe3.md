# Calling Module ইন্টিগ্রেশন
1. dart/calling/ ফোল্ডারটি lib/features/calling/ এ কপি করুন।
2. pubspec.yaml-এ pubspec_additions.yaml-এর প্যাকেজগুলো যোগ করুন -> flutter pub get
3. kotlin/CallingModule.kt কপি করুন android/app/src/main/kotlin/<আপনার/package>/ এ, প্রথম লাইনের package ঠিক করুন।
4. MainActivity.kt-তে MainActivity_snippet.kt-এর অংশ যোগ করুন।
5. AndroidManifest.xml-এ manifest/AndroidManifest_additions.xml-এর অংশ যোগ করুন।
6. android/app/build.gradle(.kts): minSdk কমপক্ষে 23 (permission_handler/speech_to_text-এর জন্য) ও compileSdk 34+ রাখুন।
7. যে কোনো জায়গা থেকে খুলুন: Navigator.push(context, MaterialPageRoute(builder: (_) => const CallingDashboardPage()));
