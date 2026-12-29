import * as THREE from 'three';

import { Fabric } from './spec';

const WEAVE: Record<Fabric['name'], number> = {
  jersey: 0, woven: 1, linen: 1, denim: 2, knit: 3, wool: 4, fleece: 4, leather: 5, silk: 6, puffer: 7, lycra: 6,
};

/**
 * Cloth shading. The colour comes from the photo (or swatch); weave, ribbing and
 * fine creases are added as surface relief, fading out before they can shimmer.
 */
export function fabricMaterial(map: THREE.Texture | null, color: string | null, fabric: Fabric, opts: { rib?: boolean; baked?: boolean } = {}): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: color ?? '#ffffff',
    map,
    roughness: fabric.rough,
    specularIntensity: fabric.name === 'leather' || fabric.name === 'puffer' ? 0.8 : fabric.name === 'silk' ? 0.6 : 0.35,
    sheen: fabric.sheen,
    sheenRoughness: fabric.name === 'silk' ? 0.35 : 0.7,
    sheenColor: new THREE.Color('#ffffff').multiplyScalar(0.35),
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });
  m.defines = { ...m.defines, WEAVE: WEAVE[fabric.name] };
  m.onBeforeCompile = (s) => {
    s.uniforms.uCrease = { value: (opts.baked ? 0.35 : 1) * (fabric.name === 'puffer' ? 0.5 : 1 - fabric.stiff * 0.4) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aCloth; varying vec4 vCloth;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCloth = aCloth;')
      // Collars show their folded side, so the shadow offset has to go that way too.
      .replace('#include <shadowmap_vertex>', 'if (aCloth.w > 1.5) transformedNormal = -transformedNormal;\n#include <shadowmap_vertex>');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec4 vCloth; // metres across, metres down, rib amount, hem distance
        uniform float uCrease;
        float h21(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
        float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
        float weave(vec2 p){
          #if WEAVE == 0
            return sin(p.x*4200.)*.5+.5;
          #elif WEAVE == 1
            return (sin(p.x*3600.)*sin(p.y*3600.))*.5+.5;
          #elif WEAVE == 2
            return sin((p.x+p.y)*3000.)*.5+.5;
          #elif WEAVE == 3
            vec2 q = p*vec2(210.,260.); float v = abs(fract(q.x)-.5)*2.; return pow(abs(sin((q.y + v*.6)*3.1416)), .6)*(1.-.75*pow(abs(v*2.-1.),4.));
          #elif WEAVE == 4
            return n2(p*1900.)*.6 + n2(p*700.)*.4;
          #elif WEAVE == 5
            return 1.-abs(n2(p*620.)*2.-1.)*.7;
          #else
            return n2(p*2600.);
          #endif
        }
        float relief(vec2 p, float rib, float px){
          float fine = 1. - smoothstep(.0002, .0011, px);
          #if WEAVE == 3
            fine = 1. - smoothstep(.0008, .0034, px);
          #endif
          float h = weave(p) * fine * (WEAVE == 3 ? .0016 : WEAVE == 5 ? .0005 : .00028);
          vec2 w = p + vec2(n2(p*7.), n2(p*7.+31.))*.06;
          float crease = n2(w*vec2(11.,20.))*.65 + n2(w*vec2(24.,31.)+7.)*.35;
          h += smoothstep(.15,.9,crease)*.0026*uCrease*(1.-rib*.8);
          h += (sin(p.x*1250.)*.5+.5) * rib * .0011 * (1.-smoothstep(.0009,.0032,px));
          return h;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float pxm = max(length(dFdx(vCloth.xy)), length(dFdy(vCloth.xy)));
        #if WEAVE == 2
          diffuseColor.rgb *= .93 + .14*n2(vCloth.xy*vec2(900.,60.)) ;
        #elif WEAVE == 4
          diffuseColor.rgb *= .92 + .16*n2(vCloth.xy*420.);
        #endif
        diffuseColor.rgb *= 1. - .1*vCloth.z;
        // Stitch line just inside each hem.
        float seam = smoothstep(.0011,.0,abs(vCloth.w-.017)) * step(.35, fract(vCloth.x*170.)) * (1.-smoothstep(.0006,.002,pxm));
        diffuseColor.rgb *= 1. - .28*seam;
        // A soft line round the outer edge of a collar, so it reads against the same cloth.
        diffuseColor.rgb *= 1. - .3*smoothstep(.074,.09,vCloth.y)*step(1.5,vCloth.w);
        // The inside is in shade, except on collars, which are folded to show it.
        if (!gl_FrontFacing && vCloth.w < 1.5) diffuseColor.rgb *= .62;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 dx = dFdx(vCloth.xy), dy = dFdy(vCloth.xy);
          float h0 = relief(vCloth.xy, vCloth.z, pxm);
          vec2 dH = vec2(relief(vCloth.xy+dx, vCloth.z, pxm)-h0, relief(vCloth.xy+dy, vCloth.z, pxm)-h0);
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 g = sign(det) * (dH.x*r1 + dH.y*r2);
          normal = normalize(abs(det)*normal - g);
        }`,
      );
  };
  m.customProgramCacheKey = () => `cloth-${WEAVE[fabric.name]}`;
  return m;
}

export function canvasTexture(c: HTMLCanvasElement, renderer: THREE.WebGLRenderer, mirror: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  if (mirror) t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  return t;
}
