/**
 * Print a scrypt hash for IIV_PORTAL_PASSWORD_HASH. Reads the password from stdin
 * so it never lands in shell history:   npx tsx script/hash-password.ts < pw.txt
 */
import { hashPassword } from "../server/auth";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { input += c; });
process.stdin.on("end", () => {
  const pw = input.replace(/\r?\n$/, "");
  if (pw.length < 12) {
    console.error("Use at least 12 characters.");
    process.exit(1);
  }
  console.log(hashPassword(pw));
});
