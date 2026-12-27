import * as THREE from 'three';

export interface WorldWetnessUniforms {
  uTime: { value: number };
  uWaterLevel: { value: number };
  uSplashHeight: { value: number };
}

/**
 * Injects physically motivated world-space ocean waterline wetting into any MeshStandardMaterial / MeshPhysicalMaterial:
 *  - Submerged & splash-zone darkening (water fills surface pores -> lowers diffuse albedo)
 *  - Capillary wicking meniscus band creeping ~0.35m above waterline
 *  - Glossy liquid water film roughness drop (0.09) catching sharp sky & Gargantua reflections
 *  - Subtle micro-drip sheen lines
 */
export function applyWorldWetness(
  mat: THREE.MeshStandardMaterial,
  uniforms: WorldWetnessUniforms,
  cacheKey = 'world_wet_v1',
  wickHeight = 0.36
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWorldWetTime = uniforms.uTime;
    shader.uniforms.uWorldWaterLevel = uniforms.uWaterLevel;
    shader.uniforms.uWorldSplashHeight = uniforms.uSplashHeight;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldWetPos;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vWorldWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWorldWetTime;
        uniform float uWorldWaterLevel;
        uniform float uWorldSplashHeight;
        varying vec3 vWorldWetPos;

        float computeWorldWetness() {
          float ripple = 0.045 * sin(vWorldWetPos.x * 3.8 + vWorldWetPos.z * 3.2 + uWorldWetTime * 1.1)
                       + 0.025 * cos(vWorldWetPos.x * 11.4 - vWorldWetPos.z * 9.7);
          float wl = uWorldWaterLevel + ripple;
          float submerged = 1.0 - smoothstep(wl - 0.03, wl + 0.05, vWorldWetPos.y);
          float wick = (1.0 - smoothstep(wl, wl + ${wickHeight.toFixed(2)} + uWorldSplashHeight, vWorldWetPos.y)) * 0.72;
          float sprayStreak = 0.5 + 0.5 * sin(vWorldWetPos.x * 18.0 + vWorldWetPos.z * 16.0 + sin(vWorldWetPos.y * 7.0) * 1.4);
          float sprayZone = (1.0 - smoothstep(wl, wl + ${(wickHeight * 2.2).toFixed(2)}, vWorldWetPos.y)) * sprayStreak * 0.32;
          return clamp(max(max(submerged, wick), sprayZone), 0.0, 1.0);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wWet = computeWorldWetness();
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.50, 0.54), wWet * 0.85);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.09, wWet * 0.86);`
      );
  };
}
