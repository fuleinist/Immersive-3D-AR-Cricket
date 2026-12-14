import { Mesh, Object3D, SkinnedMesh, Texture } from 'three';

/** For privately parsed glTF scenes only; do not release shared loader caches. */
export function disposeModel(model: Object3D) {
  const resources = new Set<{ dispose(): void }>();
  model.traverse(node => {
    if (!(node instanceof Mesh)) return;
    resources.add(node.geometry);
    if (node instanceof SkinnedMesh) resources.add(node.skeleton);
    for (const material of [node.material].flat()) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof Texture) resources.add(value);
      }
    }
  });
  for (const item of resources) {
    if (item instanceof Texture && typeof ImageBitmap !== 'undefined' && item.image instanceof ImageBitmap) {
      item.image.close();
    }
    item.dispose();
  }
}
