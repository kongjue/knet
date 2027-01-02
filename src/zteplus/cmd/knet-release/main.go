package main

import (
	"flag"
	"fmt"
	"os"
	"zteplus/cmd/knet-release/sign"
)

func main() {
	var o sign.Options
	flag.StringVar(&o.Package, "package", "", "CRC32 knet-arm64.xz")
	flag.StringVar(&o.Product, "product-version", "", "KNet version")
	flag.StringVar(&o.Build, "product-build", "", "numeric KNet build")
	flag.StringVar(&o.Version, "version", "", "host compatibility version")
	flag.StringVar(&o.URL, "url", "", "HTTPS package URL")
	flag.StringVar(&o.Notes, "notes", "", "release notes")
	flag.StringVar(&o.Key, "key", "", "Ed25519 seed file")
	flag.StringVar(&o.Public, "pub", "", "built-in base64 public key file")
	out := flag.String("out", "manifest.json", "new output file")
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	if err := run(o, *out); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(o sign.Options, path string) error {
	data, err := sign.Manifest(o)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return err
	}
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
