import { MeshReflectorMaterial } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Color, Float32BufferAttribute, PlaneGeometry, type BufferGeometry, type Mesh } from 'three';
import { QA } from '../qa';
import { useGarage } from '../state/store';
import { departing } from './departure';
import { ROOM, TUBES } from './layout';
import { CorrugatedWall, HangingTube, OilDrum, RollerDoor, Shelf, TireStack, ToolChest, Workbench } from './props';
import { garageTextures } from './textures';

/**
 * Night outside, behind the door: a dark sky over a street lit orange, there only while the door is up (Drive out), so
 * the shut door's slats show the back wall through their gaps as they always have.
 */
function Outside({ geometry }: { geometry: BufferGeometry }) {
  const mesh = useRef<Mesh>(null);
  useFrame(() => {
    mesh.current!.visible = departing().door > 0;
  });
  useEffect(() => {
    if (QA) Object.assign(window, { garageOutside: () => mesh.current?.visible ?? false });
  }, []);
  return (
    <mesh ref={mesh} position={[0, 1.73, ROOM.back + 0.03]} geometry={geometry} visible={false}>
      <meshBasicMaterial vertexColors />
    </mesh>
  );
}

export function Garage() {
  const textures = useMemo(garageTextures, []);
  const outside = useMemo(() => {
    const plane = new PlaneGeometry(5, 3.45);
    const [sky, street] = [new Color('#080d16').toArray(), new Color('#5a3a16').toArray()];
    return plane.setAttribute('color', new Float32BufferAttribute([...sky, ...sky, ...street, ...street], 3));
  }, []);
  const high = useGarage((state) => state.quality) === 'high';
  const depth = ROOM.front - ROOM.back;
  const zMid = (ROOM.front + ROOM.back) / 2;
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, zMid]} receiveShadow>
        <planeGeometry args={[ROOM.halfWidth * 2, depth]} />
        <MeshReflectorMaterial
          color="#62666b"
          map={textures.floor}
          roughnessMap={textures.floorRoughness}
          roughness={1}
          metalness={0.2}
          blur={high ? [400, 120] : [0, 0]}
          resolution={high ? 1024 : 256}
          mixBlur={1}
          mixStrength={high ? 2.2 : 0.8}
          mixContrast={1}
          depthScale={1.2}
          minDepthThreshold={0.4}
          maxDepthThreshold={1.4}
          mirror={0}
        />
      </mesh>
      <mesh position={[0, ROOM.height, zMid]} rotation-x={Math.PI / 2}>
        <planeGeometry args={[ROOM.halfWidth * 2, depth]} />
        <meshStandardMaterial color="#0b0d10" roughness={1} />
      </mesh>
      {[-4, 0, 4].map((z) => (
        <mesh key={z} position={[0, ROOM.height - 0.15, z]}>
          <boxGeometry args={[ROOM.halfWidth * 2, 0.3, 0.16]} />
          <meshStandardMaterial color="#1c1f23" metalness={0.6} roughness={0.6} />
        </mesh>
      ))}
      <mesh position={[0, ROOM.height / 2, ROOM.back]} receiveShadow>
        <planeGeometry args={[ROOM.halfWidth * 2, ROOM.height]} />
        <meshStandardMaterial map={textures.backWall} color="#8a8e94" roughness={0.95} />
      </mesh>
      <mesh position={[0, ROOM.height / 2, ROOM.front]} rotation-y={Math.PI}>
        <planeGeometry args={[ROOM.halfWidth * 2, ROOM.height]} />
        <meshStandardMaterial map={textures.backWall} color="#6e7278" roughness={0.95} />
      </mesh>
      <CorrugatedWall width={depth} height={ROOM.height} position={[ROOM.halfWidth, 0, zMid]} rotationY={-Math.PI / 2} map={textures.wall} />
      <CorrugatedWall width={depth} height={ROOM.height} position={[-ROOM.halfWidth, 0, zMid]} rotationY={Math.PI / 2} map={textures.wall} />
      <Outside geometry={outside} />
      <RollerDoor position={[0, 0, ROOM.back + 0.06]} map={textures.door} lift={() => departing().door} />
      <Workbench position={[7.95, 0, -2.2]} rotationY={-Math.PI / 2} />
      <ToolChest position={[8.0, 0, 1.6]} rotationY={-Math.PI / 2} />
      <Shelf position={[-8.15, 0, -2.6]} rotationY={Math.PI / 2} />
      <TireStack position={[-7.6, 0, 1.2]} />
      <TireStack position={[-7.0, 0, 1.9]} count={3} />
      <OilDrum position={[-7.7, 0, 3.2]} />
      <OilDrum position={[-7.1, 0, 3.6]} color="#7a2a22" />
      {TUBES.map((tube) => (
        <HangingTube key={tube.position.join(',')} position={tube.position} flicker={tube.flicker} />
      ))}
    </group>
  );
}
