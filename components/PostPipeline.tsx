/**
 * Broadcast post grade (issue #38, Phase 2): the three.js EffectComposer
 * pipeline wired into R3F. RenderPass captures the scene, UnrealBloomPass
 * adds the HDR glow, a ShaderPass applies the classic vignette and
 * OutputPass applies the tone mapping and the sRGB conversion once.
 *
 * Mounting this component takes over rendering: useFrame with priority 1
 * disables R3F's automatic render (subscribe/unsubscribe adjust the internal
 * priority count, verified against @react-three/fiber 8.15.12), so the
 * composer draws every frame instead. gl.toneMapping and gl.outputColorSpace
 * are left alone - the R3F defaults (ACESFilmic + sRGB) are what OutputPass
 * reproduces at the end of the chain.
 */
import React, { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector2 } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { VIGNETTE_SHADER, type PostGradeSettings } from '../services/postGrade';

export const PostPipeline: React.FC<{ grade: PostGradeSettings }> = ({ grade }) => {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);

  // Built once per renderer/scene/camera: the grade values are pushed into
  // the passes below, so a tier change never rebuilds the composer.
  const { composer, bloomPass, vignettePass } = useMemo(() => {
    const composer = new EffectComposer(gl);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new Vector2(size.width, size.height),
      grade.bloom.strength,
      grade.bloom.radius,
      grade.bloom.threshold,
    );
    composer.addPass(bloomPass);
    const vignettePass = new ShaderPass(VIGNETTE_SHADER);
    composer.addPass(vignettePass);
    composer.addPass(new OutputPass());
    return { composer, bloomPass, vignettePass };
  }, [gl, scene, camera]);

  // Push the resolved grade into the passes without rebuilding anything.
  useEffect(() => {
    bloomPass.threshold = grade.bloom.threshold;
    bloomPass.strength = grade.bloom.strength;
    bloomPass.radius = grade.bloom.radius;
    vignettePass.uniforms.offset.value = grade.vignette.offset;
    vignettePass.uniforms.darkness.value = grade.vignette.darkness;
  }, [
    bloomPass,
    vignettePass,
    grade.bloom.threshold,
    grade.bloom.strength,
    grade.bloom.radius,
    grade.vignette.offset,
    grade.vignette.darkness,
  ]);

  // Exposure follows the lighting preset; the previous value goes back on
  // cleanup so unmounting never leaves the renderer dark or blown out.
  useEffect(() => {
    const previous = gl.toneMappingExposure;
    gl.toneMappingExposure = grade.exposure;
    return () => {
      gl.toneMappingExposure = previous;
    };
  }, [gl, grade.exposure]);

  // Keep the composer buffers in step with the canvas size and pixel ratio.
  useEffect(() => {
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
  }, [composer, size.width, size.height, dpr]);

  // Release the render targets and the passes on unmount.
  useEffect(() => () => composer.dispose(), [composer]);

  // Priority 1 subscriber: R3F stops rendering automatically and the
  // composer draws the frame instead.
  useFrame((_, delta) => {
    composer.render(delta);
  }, 1);

  return null;
};
