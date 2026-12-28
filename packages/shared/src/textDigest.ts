import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** SHA-256 hex of a text. The server stores it and the clients compare it, so both use this. */
export const textDigest = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
