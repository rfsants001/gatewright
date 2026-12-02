import { describe, expect, it } from "vitest";
import { decodeWslOutput, distroOf, fromUnc, parseDistroList, toUnc } from "./wsl.js";

describe("wsl distro list", () => {
  it("decodes the UTF-16LE output of wsl.exe -l -q, with BOM and CRLF", () => {
    const raw = Buffer.from("\uFEFFUbuntu\r\nDebian\r\ndocker-desktop\r\n", "utf16le");
    expect(decodeWslOutput(raw)).toBe("Ubuntu\r\nDebian\r\ndocker-desktop\r\n");
    expect(parseDistroList(raw)).toEqual([{ name: "Ubuntu" }, { name: "Debian" }]);
  });

  it("also accepts UTF-8 output (WSL_UTF8=1)", () => {
    expect(parseDistroList(Buffer.from("Ubuntu-24.04\n", "utf8"))).toEqual([{ name: "Ubuntu-24.04" }]);
  });
});

describe("UNC ↔ Linux paths", () => {
  it("converts both UNC forms, with spaces and accents", () => {
    expect(fromUnc("\\\\wsl.localhost\\Ubuntu\\home\\rafa\\meu projeto\\ação")).toEqual({ distro: "Ubuntu", path: "/home/rafa/meu projeto/ação" });
    expect(fromUnc("\\\\wsl$\\Ubuntu-24.04\\home\\rafa\\")).toEqual({ distro: "Ubuntu-24.04", path: "/home/rafa" });
    expect(fromUnc("//wsl.localhost/Ubuntu")).toEqual({ distro: "Ubuntu", path: "/" });
  });

  it("leaves Windows and Linux paths alone", () => {
    expect(fromUnc("C:\\Users\\rafa\\dev")).toBeNull();
    expect(fromUnc("\\\\server\\share\\x")).toBeNull();
    expect(fromUnc("/home/rafa")).toBeNull();
  });

  it("round-trips", () => {
    const unc = toUnc("Ubuntu", "/home/rafa/meu projeto");
    expect(unc).toBe("\\\\wsl.localhost\\Ubuntu\\home\\rafa\\meu projeto");
    expect(fromUnc(unc)).toEqual({ distro: "Ubuntu", path: "/home/rafa/meu projeto" });
    expect(() => toUnc("Ubuntu", "home")).toThrow();
  });

  it("reads the distro out of an environment id", () => {
    expect(distroOf("wsl:Ubuntu")).toBe("Ubuntu");
    expect(distroOf("local")).toBeUndefined();
  });
});
