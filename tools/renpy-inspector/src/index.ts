import { inspectRenpyGame } from "@lumatl/renpy-adapter";
const target = process.argv[2];
if (!target) throw new Error("Usage: renpy-inspector <game-folder>");
console.log(JSON.stringify(inspectRenpyGame(target), null, 2));
