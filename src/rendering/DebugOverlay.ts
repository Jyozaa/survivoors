import * as THREE from 'three';
import type { SelectionTarget } from '@/core/types';
import type { SimulationEngine } from '@/simulation/SimulationEngine';
import { VOXEL_SCALE } from '@/world/VoxelWorld';

/**
 * Toggleable 3D Developer / AI & Navigation Debug Visualizer.
 * Hidden during normal gameplay (toggle with 'D' key or Settings).
 *
 * Shows:
 * - Live navigation grid cells (walkable green, blocked crimson, hazard orange, bridge cyan).
 * - Selected villager's exact active A* path waypoints.
 * - Accepted (green) vs rejected (red) destination candidates.
 */
export class DebugOverlay {
  readonly group = new THREE.Group();

  private navCellsMesh: THREE.InstancedMesh;
  private navCellGeo: THREE.PlaneGeometry;
  private navCellMat: THREE.MeshBasicMaterial;

  private pathLine: THREE.Line;
  private pathGeo: THREE.BufferGeometry;
  private pathMat: THREE.LineBasicMaterial;

  private candMesh: THREE.InstancedMesh;
  private candGeo: THREE.SphereGeometry;
  private candMat: THREE.MeshBasicMaterial;

  private ipMesh: THREE.InstancedMesh;
  private ipGeo: THREE.OctahedronGeometry;
  private ipMat: THREE.MeshBasicMaterial;

  private dummy = new THREE.Object3D();
  private col = new THREE.Color();
  private lastNavRev = -1;
  private updateAccum = 0;

  constructor(maxNavCells = 96 * 96) {
    this.group.visible = false;

    this.navCellGeo = new THREE.PlaneGeometry(VOXEL_SCALE * 1.85, VOXEL_SCALE * 1.85);
    this.navCellGeo.rotateX(-Math.PI / 2);
    this.navCellMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.navCellsMesh = new THREE.InstancedMesh(this.navCellGeo, this.navCellMat, maxNavCells);
    this.navCellsMesh.frustumCulled = false;
    this.navCellsMesh.renderOrder = 15;
    this.group.add(this.navCellsMesh);

    this.pathGeo = new THREE.BufferGeometry();
    this.pathMat = new THREE.LineBasicMaterial({ color: '#F5C451', depthTest: false });
    this.pathLine = new THREE.Line(this.pathGeo, this.pathMat);
    this.pathLine.renderOrder = 20;
    this.group.add(this.pathLine);

    this.candGeo = new THREE.SphereGeometry(0.18, 10, 8);
    this.candMat = new THREE.MeshBasicMaterial({ depthTest: false });
    this.candMesh = new THREE.InstancedMesh(this.candGeo, this.candMat, 32);
    this.candMesh.count = 0;
    this.candMesh.renderOrder = 21;
    this.group.add(this.candMesh);

    this.ipGeo = new THREE.OctahedronGeometry(0.11, 0);
    this.ipMat = new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.85 });
    this.ipMesh = new THREE.InstancedMesh(this.ipGeo, this.ipMat, 256);
    this.ipMesh.count = 0;
    this.ipMesh.renderOrder = 19;
    this.group.add(this.ipMesh);
  }

  update(engine: SimulationEngine, selection: SelectionTarget | null, enabled: boolean, realDt: number): void {
    this.group.visible = enabled;
    if (!enabled) return;

    this.updateAccum += realDt;
    const nav = engine.civ.nav;
    const halfX = engine.world.sizeX * 0.5;
    const halfZ = engine.world.sizeZ * 0.5;

    // Refresh nav cell visualization when navRevision changes or every 0.4s for hazards
    if (nav.navRevision !== this.lastNavRev || this.updateAccum >= 0.4) {
      this.lastNavRev = nav.navRevision;
      this.updateAccum = 0;

      let count = 0;
      for (let nz = 1; nz < nav.height - 1; nz++) {
        for (let nx = 1; nx < nav.width - 1; nx++) {
          const idx = nz * nav.width + nx;
          const elev = nav.elevation[idx];
          const walk = nav.walkable[idx] === 1;
          const haz = nav.hazard[idx];
          const predHaz = nav.predictedHazard[idx];
          const bridge = nav.isBridgeCell[idx] === 1;

          // Keep visual density clean: draw blocked, hazard, predicted hazard, bridge, and every 2nd walkable cell
          if (walk && haz < 0.08 && predHaz < 0.2 && !bridge && (nx + nz) % 2 !== 0) continue;

          const wx = (nx * nav.cellSize + 1 - halfX) * VOXEL_SCALE;
          const wy = (elev + 0.14) * VOXEL_SCALE;
          const wz = (nz * nav.cellSize + 1 - halfZ) * VOXEL_SCALE;

          this.dummy.position.set(wx, wy, wz);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.navCellsMesh.setMatrixAt(count, this.dummy.matrix);

          if (haz > 0.25) {
            this.col.set('#E96837');
          } else if (predHaz > 0.22) {
            this.col.set('#F0A83A');
          } else if (bridge) {
            this.col.set('#64D2E6');
          } else if (!walk) {
            this.col.set('#B8423E');
          } else {
            this.col.set('#74B86E');
          }
          this.navCellsMesh.setColorAt(count, this.col);
          count++;
        }
      }
      this.navCellsMesh.count = count;
      this.navCellsMesh.instanceMatrix.needsUpdate = true;
      if (this.navCellsMesh.instanceColor) this.navCellsMesh.instanceColor.needsUpdate = true;

      // Render explicit walkable structure interaction points
      let ipCount = 0;
      for (const s of engine.civ.structures) {
        if (s.state === 'ruined') continue;
        for (const ip of s.interactionPoints) {
          if (ipCount >= 256) break;
          const wy = engine.world.getGroundHeight(ip.x, ip.z);
          this.dummy.position.set(
            (ip.x - halfX) * VOXEL_SCALE,
            (wy + 0.85) * VOXEL_SCALE,
            (ip.z - halfZ) * VOXEL_SCALE
          );
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.ipMesh.setMatrixAt(ipCount, this.dummy.matrix);
          this.col.set(ip.kind === 'loading' ? '#F5C451' : ip.kind === 'work' ? '#7CE078' : '#70D6EE');
          this.ipMesh.setColorAt(ipCount, this.col);
          ipCount++;
        }
      }
      this.ipMesh.count = ipCount;
      this.ipMesh.instanceMatrix.needsUpdate = true;
      if (this.ipMesh.instanceColor) this.ipMesh.instanceColor.needsUpdate = true;
    }

    // Selected villager's exact active A* path & candidate markers
    const villager =
      selection?.kind === 'villager' && selection.id
        ? engine.civ.villagers.find((v) => v.id === selection.id && v.status !== 'deceased')
        : null;

    if (villager && villager.path.length > villager.pathIndex) {
      const pts: number[] = [];
      pts.push(
        (villager.x - halfX) * VOXEL_SCALE,
        (villager.y + 1.2) * VOXEL_SCALE,
        (villager.z - halfZ) * VOXEL_SCALE
      );
      for (let i = villager.pathIndex; i < villager.path.length; i++) {
        const wp = villager.path[i];
        const wy = engine.world.getGroundHeight(wp.x, wp.z);
        pts.push(
          (wp.x - halfX) * VOXEL_SCALE,
          (wy + 1.2) * VOXEL_SCALE,
          (wp.z - halfZ) * VOXEL_SCALE
        );
      }
      this.pathGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.pathLine.visible = true;
    } else {
      this.pathLine.visible = false;
    }

    if (villager && villager.candidatePoints && villager.candidatePoints.length > 0) {
      let cCount = 0;
      for (const cp of villager.candidatePoints.slice(0, 32)) {
        const wy = engine.world.getGroundHeight(cp.x, cp.z);
        this.dummy.position.set(
          (cp.x - halfX) * VOXEL_SCALE,
          (wy + 1.6) * VOXEL_SCALE,
          (cp.z - halfZ) * VOXEL_SCALE
        );
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.candMesh.setMatrixAt(cCount, this.dummy.matrix);
        this.col.set(cp.accepted ? '#7CE078' : '#E55A4F');
        this.candMesh.setColorAt(cCount, this.col);
        cCount++;
      }
      this.candMesh.count = cCount;
      this.candMesh.instanceMatrix.needsUpdate = true;
      if (this.candMesh.instanceColor) this.candMesh.instanceColor.needsUpdate = true;
    } else {
      this.candMesh.count = 0;
    }
  }

  dispose(): void {
    this.navCellGeo.dispose();
    this.navCellMat.dispose();
    this.pathGeo.dispose();
    this.pathMat.dispose();
    this.candGeo.dispose();
    this.candMat.dispose();
    this.ipGeo.dispose();
    this.ipMat.dispose();
  }
}
