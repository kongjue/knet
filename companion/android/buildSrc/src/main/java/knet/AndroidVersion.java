package knet;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shared by the Gradle APK build and the offline command-line preflight. */
public final class AndroidVersion {
    public static final String DEFAULT_NAME = "1.1.2";
    private static final int MAX = 2_100_000_000;
    private static final Pattern VERSION = Pattern.compile(
        "v?(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]?)\\.(0|[1-9][0-9]?)" +
        "(?:-(alpha|beta|rc)\\.([1-9][0-9]{0,2}))?" +
        "(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?");

    private AndroidVersion() {}

    private static int number(String input, String name) {
        if (!input.matches("[1-9][0-9]{0,9}") || Long.parseLong(input) > MAX) {
            throw new IllegalArgumentException(name + " must be in 1.." + MAX);
        }
        return Integer.parseInt(input);
    }

    private static int automatic(String version) {
        // Preserve the existing disposable CI preview format, outside the release sequence.
        if (version.matches("v?0\\.0\\.0-preview-[0-9A-Fa-f]{7,40}")) return 1;
        Matcher m = VERSION.matcher(version);
        if (!m.matches()) throw new IllegalArgumentException("Unsupported Android version: " + version);
        int core = (Integer.parseInt(m.group(1)) * 100 + Integer.parseInt(m.group(2))) * 100
            + Integer.parseInt(m.group(3));
        int rank = 999;
        if (m.group(4) != null) {
            int serial = Integer.parseInt(m.group(5));
            if (serial > 300) throw new IllegalArgumentException("Prerelease sequence must be 1..300");
            rank = switch (m.group(4)) {
                case "alpha" -> serial;
                case "beta" -> 300 + serial;
                case "rc" -> 600 + serial;
                default -> throw new IllegalArgumentException("Unsupported prerelease");
            };
        }
        // Reserve the low range for historical codes such as 804 and 10102.
        long result = 100_000L + 1000L * core + rank;
        if (result > MAX) throw new IllegalArgumentException("Android versionCode exceeds " + MAX);
        return (int) result;
    }

    public static int resolve(String version, String override, String previous) {
        int code = override == null || override.isEmpty() ? automatic(version.isEmpty() ? DEFAULT_NAME : version)
            : number(override, "ANDROID_VERSION_CODE");
        if (previous != null && !previous.isEmpty() && code <= number(previous, "ANDROID_PREVIOUS_VERSION_CODE")) {
            throw new IllegalArgumentException("versionCode must exceed the last distributed code");
        }
        return code;
    }

    public static void main(String[] args) {
        System.out.println(resolve(args[0], System.getenv("ANDROID_VERSION_CODE"),
            System.getenv("ANDROID_PREVIOUS_VERSION_CODE")));
    }
}
