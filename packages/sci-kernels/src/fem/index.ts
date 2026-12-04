// ==========================================================================
// FEM core — barrel. Pure TypeScript finite-element kernel: planar meshing
// (Bowyer–Watson Delaunay), P1 assembly, boundary conditions, physics
// (Poisson / transient heat / plane elasticity), a self-contained CG solver
// and post-processing. Zero DOM, no dependencies outside this folder.
// ==========================================================================

export * from './mesh/types';
export * from './mesh/domain';
export * from './mesh/delaunay';
export * from './mesh/refine';
export * from './mesh/quality';
export * from './mesh/hex';
export * from './mesh/p2';
export * from './mesh/elements';
export * from './mesh/elementRegistry';
export * from './mesh/quadratic3d';
export * from './assemble/basis';
export * from './assemble/stiffness';
export * from './assemble/mass';
export * from './assemble/p2';
export * from './assemble/load';
export * from './assemble/hex8Kernel';
export * from './assemble/quadratic3d';
export * from './assemble/faceLoad';
export * from './assemble/remoteLoad';
export * from './bc/dirichlet';
export * from './bc/neumann';
export * from './bc/robin';
export * from './physics/types';
export * from './physics/poisson';
export * from './physics/heat';
export * from './physics/elasticity';
export * from './physics/dynamics';
export * from './physics/plasticity';
export * from './physics/plasticity2d';
export * from './physics/elasticity3d';
export * from './physics/elasticity3dQuadratic';
export * from './physics/plasticity3d';
export * from './physics/nonlinear';
export * from './physics/nonlinear3d';
export * from './physics/structural3dLoads';
export * from './physics/thermalStructural';
export * from './solve/cg';
export * from './solve/stationary';
export * from './solve/eigen';
export * from './solve/lanczos';
export * from './solve/transient';
export * from './solve/newmark';
export * from './solve/hht';
export * from './solve/newton';
export * from './solve/precond';
export * from './solve/direct';
export * from './solve/multigrid';
export * from './solve/amg';
export * from './solve/hybrid';
export * from './solve/gmres';
export * from './solve/structuralTransient';
export * from './assemble/parallel';
export * from './post/stress';
export * from './post/fatigue';
