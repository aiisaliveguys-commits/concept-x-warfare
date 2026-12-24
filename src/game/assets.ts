import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

const urls = import.meta.glob("../assets/*.{glb,hdr,webp}", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

const urlOf = (file: string) => urls[`../assets/${file}`];

/** Inlined assets arrive as data URIs; decode them directly so no network access is needed. */
async function bytes(url: string): Promise<ArrayBuffer> {
  if (!url) throw new Error("Missing asset file");
  const comma = url.indexOf(",");
  if (!url.startsWith("data:")) return (await fetch(url)).arrayBuffer();
  const bin = atob(url.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

const MODELS = [
  "soldier",
  "concrete_road_barrier",
  "covered_car",
  "street_lamp_01",
  "ammo_box",
  "wooden_military_crate",
  "barrel_03",
  "medical_box",
  "utility_box_01",
  "trashbag",
] as const;
export type ModelName = (typeof MODELS)[number];

const SURFACES = ["asphalt", "plaster", "plaster2", "pavement", "brick", "debris", "iron"] as const;
export type SurfaceName = (typeof SURFACES)[number];
export interface Surface {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface Assets {
  models: Record<ModelName, GLTF>;
  surfaces: Record<SurfaceName, Surface>;
  sky: THREE.Texture;
  hdr: THREE.DataTexture;
}

export async function loadAssets(onProgress: (p: number) => void): Promise<Assets> {
  const total = MODELS.length + SURFACES.length * 3 + 2;
  let done = 0;
  const tick = <T>(v: T) => {
    onProgress(++done / total);
    return v;
  };
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const tl = new THREE.TextureLoader();

  const tex = async (file: string, srgb: boolean) => {
    const t = tick(await tl.loadAsync(urlOf(file)));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };

  const models = {} as Assets["models"];
  const surfaces = {} as Assets["surfaces"];
  let sky!: THREE.Texture;
  let hdr!: THREE.DataTexture;

  await Promise.all([
    ...MODELS.map(async (m) => {
      models[m] = tick(await gltf.parseAsync(await bytes(urlOf(`${m}.glb`)), ""));
    }),
    ...SURFACES.map(async (s) => {
      const [map, normalMap, roughnessMap] = await Promise.all([
        tex(`${s}_d.webp`, true),
        tex(`${s}_n.webp`, false),
        tex(`${s}_r.webp`, false),
      ]);
      surfaces[s] = { map, normalMap, roughnessMap };
    }),
    tex("sky.webp", true).then((t) => (sky = t)),
    (async () => {
      const hdrUrl = urlOf("sky.hdr");
      if (hdrUrl) {
        try {
          const d = new HDRLoader().parse(await bytes(hdrUrl));
          const t = new THREE.DataTexture(
            d.data as Uint16Array<ArrayBuffer>, d.width, d.height, THREE.RGBAFormat, d.type,
          );
          t.mapping = THREE.EquirectangularReflectionMapping;
          t.colorSpace = THREE.LinearSRGBColorSpace;
          t.minFilter = t.magFilter = THREE.LinearFilter;
          t.flipY = true;
          t.needsUpdate = true;
          hdr = tick(t);
          return;
        } catch {
          // Fall through to the gradient fallback below.
        }
      }
      // Fallback: sky.hdr was not present in the uploaded files.
      // Build a tiny warm equirect gradient so environment lighting still works
      // and the game loads instead of failing on a missing HDR.
      const w = 64;
      const h = 32;
      const data = new Uint8Array(w * h * 4);
      const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
      for (let y = 0; y < h; y++) {
        const v = y / (h - 1); // 0 = top of sky, 1 = bottom of ground
        let r: number, g: number, b: number;
        if (v < 0.5) {
          const x = v / 0.5;
          r = lerp(125, 255, x); g = lerp(145, 211, x); b = lerp(165, 161, x);
        } else {
          const x = (v - 0.5) / 0.5;
          r = lerp(255, 92, x); g = lerp(211, 84, x); b = lerp(161, 72, x);
        }
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
      }
      const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.mapping = THREE.EquirectangularReflectionMapping;
      t.colorSpace = THREE.LinearSRGBColorSpace;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.flipY = true;
      t.needsUpdate = true;
      hdr = tick(t);
    })(),
  ]);
  return { models, surfaces, sky, hdr };
}
