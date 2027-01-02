/** Our packages end in .kpkg. Upstream plugins use .rpkg with the same format inside. */
export const PACKAGE_ACCEPT = ".kpkg,.rpkg";
export const isPackageName = (name: string) => /\.[kr]pkg$/i.test(name);
