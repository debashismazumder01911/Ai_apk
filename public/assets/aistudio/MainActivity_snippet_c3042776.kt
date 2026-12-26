// আপনার বিদ্যমান MainActivity.kt-তে শুধু এই অংশ যোগ করুন (বাকি কিছু মুছবেন না):
import io.flutter.embedding.engine.FlutterEngine

override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    CallingModule(applicationContext).register(flutterEngine.dartExecutor.binaryMessenger)
}
