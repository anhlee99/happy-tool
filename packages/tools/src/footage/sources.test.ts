import assert from "node:assert/strict";
import { test } from "node:test";
import { pickPexelsFile, slugWords } from "./pexels.ts";
import { pickPixabayRendition } from "./pixabay.ts";
import { pickDerivative } from "./wikimedia.ts";

test("stock sources select the full-HD portrait clip and skip empty renditions", () => {
  const hd = { width:1080, height:1920, url:"hd" };
  const large = { width:2160, height:3840, url:"4k" };
  assert.equal(pickPexelsFile([large,hd].map(f=>({...f,link:f.url})))?.link,"hd");
  assert.equal(pickPixabayRendition({large,medium:hd,small:{...hd,url:""}})?.url,"hd");
  assert.equal(pickDerivative({...large,descriptionurl:"",derivatives:[large,hd].map(f=>({...f,src:f.url+".mp4"}))}).url,"hd.mp4");
  assert.equal(slugWords("https://example.com/video/long-shadow-1234/"),"long shadow");
});
