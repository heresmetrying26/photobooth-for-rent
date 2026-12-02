public class KtcWrap {
    public static void main(String[] a) throws Exception {
        System.setProperty("java.version", "21.0.5");
        org.jetbrains.kotlin.cli.jvm.K2JVMCompiler.main(a);
    }
}
