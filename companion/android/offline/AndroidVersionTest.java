import knet.AndroidVersion;

public final class AndroidVersionTest {
    static int code(String version) {
        return AndroidVersion.resolve(version, null, null);
    }

    static void reject(String version, String override, String previous) {
        try {
            AndroidVersion.resolve(version, override, previous);
            throw new AssertionError("Unexpectedly accepted " + version + " / " + override + " / " + previous);
        } catch (IllegalArgumentException expected) {
            // Invalid version data must not silently fall back to a historical code.
        }
    }

    public static void main(String[] args) {
        if (code("v0.8.4-beta.2") != 904302 || code("0.8.4-beta.3") != 904303 ||
            code("0.8.4") != 904999 || code("0.8.4+build.5") != code("0.8.4")) {
            throw new AssertionError("versionCode mapping changed");
        }
        int last = 10102;
        for (String core : new String[]{"0.0.0","0.8.3","0.8.4","0.8.5","0.8.99","0.9.0",
                "0.99.99","1.0.0","209.98.99"}) {
            for (String channel : new String[]{"alpha","beta","rc"}) {
                for (int i = 1; i <= 300; i++) {
                    String v = core + "-" + channel + "." + i;
                    if (code(v) <= last) throw new AssertionError(v);
                    last = code(v);
                }
            }
            if (code(core) <= last) throw new AssertionError(core);
            last = code(core);
        }
        for (String invalid : new String[]{"0.8.4-beta.0","0.8.4-beta.301","0.8.4-rc.01","1.0",
                "1.100.0","1.0.100","209.99.0","999999999.0.0","0.8.4-dev","0.8.4+"}) {
            reject(invalid, null, null);
        }
        for (String invalid : new String[]{"0","-1","abc","2100000001","99999999999999999999"}) {
            reject("0.8.4", invalid, null);
            reject("0.8.4", null, invalid);
        }
        reject("0.8.4-beta.3", null, "904303");
        reject("0.8.4-beta.3", "904302", "904303");
        if (AndroidVersion.resolve("0.8.4-beta.3", "904304", "904303") != 904304 ||
            code("0.0.0-preview-abcdef0") != 1) throw new AssertionError("override or preview");
        System.out.println("PASS: 8109 ordered versions, legacy migration, bounds and overrides");
    }
}
