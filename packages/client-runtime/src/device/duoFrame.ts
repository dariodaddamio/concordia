import {
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
} from "three";

// Scene units are roughly centimetres. Both screens match the canvases createDuoViewer draws into.
const HEIGHT = 11.25;
const INNER_HALF_WIDTH = 8;
const COVER_WIDTH = (HEIGHT * 784) / 1140;
const BEZEL = 0.35;
const DEPTH = 0.5;
const LIFT = 0.01;

/** A rectangle from the hinge at x=0 towards `direction`, rounded at its two outer corners. */
function leafShape(direction: -1 | 1, width: number, height: number, radius: number) {
  const top = height / 2;
  const outer = direction * width;
  const inset = outer - direction * radius;
  const shape = new Shape();
  shape.moveTo(0, -top);
  shape.lineTo(inset, -top);
  shape.quadraticCurveTo(outer, -top, outer, radius - top);
  shape.lineTo(outer, top - radius);
  shape.quadraticCurveTo(outer, top, inset, top);
  shape.lineTo(0, top);
  shape.closePath();
  return shape;
}

function roundedShape(width: number, height: number, radius: number) {
  const x = width / 2;
  const y = height / 2;
  const shape = new Shape();
  shape.moveTo(radius - x, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, radius - y);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(radius - x, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, radius - y);
  shape.quadraticCurveTo(-x, -y, radius - x, -y);
  return shape;
}

/**
 * A plain folding phone of our own, in the shape createDuoScene expects. The hinge axis lies in the
 * inner face, so the two halves close onto each other without overlapping.
 */
export function createDuoFrame() {
  const body = new MeshStandardMaterial({ color: 0x59636f, metalness: 0.6, roughness: 0.35 });
  // createDuoScene swaps the live screen in for this.
  const blank = new MeshBasicMaterial({ color: 0x080a10 });
  const asset = new Group();
  const mesh = (parent: Group, geometry: Mesh["geometry"], material = blank, name = "") => {
    const next = new Mesh<Mesh["geometry"], MeshBasicMaterial | MeshStandardMaterial>(
      geometry,
      material,
    );
    next.name = name;
    parent.add(next);
    return next;
  };
  const half = (direction: -1 | 1, side: "left" | "right") => {
    const group = new Group();
    group.name = `${side}-half`;
    asset.add(group);
    const shell = new ExtrudeGeometry(
      leafShape(direction, INNER_HALF_WIDTH + BEZEL, HEIGHT + BEZEL * 2, 0.9),
      { depth: DEPTH, bevelEnabled: false },
    );
    shell.translate(0, 0, -DEPTH);
    group.add(new Mesh(shell, body));
    const display = new ShapeGeometry(leafShape(direction, INNER_HALF_WIDTH, HEIGHT, 0.55));
    display.translate(0, 0, LIFT);
    mesh(group, display, blank, `inner-display-${side}`);
    return group;
  };
  const left = half(-1, "left");
  half(1, "right");
  const cover = new ShapeGeometry(roundedShape(COVER_WIDTH, HEIGHT, 0.55));
  cover.rotateY(Math.PI);
  cover.translate(-(INNER_HALF_WIDTH + BEZEL) / 2, 0, -DEPTH - LIFT);
  mesh(left, cover, blank, "cover-display");
  // The half round behind the axis fills the wedge that opens between the backs.
  asset.add(
    new Mesh(
      new CylinderGeometry(DEPTH, DEPTH, HEIGHT - 1, 24, 1, false, Math.PI / 2, Math.PI),
      body,
    ),
  );
  return {
    asset,
    dispose() {
      asset.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
      body.dispose();
      blank.dispose();
    },
  };
}
