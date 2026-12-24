//! Geometry, mesh and rendering-support kernels: BVH ray tracing, marching
//! tetrahedra iso-surfaces, 2D Bowyer-Watson Delaunay triangulation and mesh
//! quality diagnostics.

use super::NumericError;

pub type Vec3 = [f64; 3];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ray {
    pub origin: Vec3,
    pub direction: Vec3,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hit {
    pub t: f64,
    pub triangle: usize,
    pub point: Vec3,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub min: Vec3,
    pub max: Vec3,
}

impl Bounds {
    pub fn from_triangles(triangles: &[[Vec3; 3]]) -> Result<Self, NumericError> {
        if triangles.is_empty() {
            return Err(NumericError::EmptyMatrix);
        }
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        for tri in triangles {
            for v in tri {
                for k in 0..3 {
                    min[k] = min[k].min(v[k]);
                    max[k] = max[k].max(v[k]);
                }
            }
        }
        Ok(Self { min, max })
    }

    fn intersect_ray(&self, ray: &Ray) -> Option<(f64, f64)> {
        let mut tmin = f64::NEG_INFINITY;
        let mut tmax = f64::INFINITY;
        for k in 0..3 {
            if ray.direction[k].abs() < 1e-12 {
                if ray.origin[k] < self.min[k] || ray.origin[k] > self.max[k] {
                    return None;
                }
                continue;
            }
            let inv = 1.0 / ray.direction[k];
            let mut t0 = (self.min[k] - ray.origin[k]) * inv;
            let mut t1 = (self.max[k] - ray.origin[k]) * inv;
            if t0 > t1 {
                std::mem::swap(&mut t0, &mut t1);
            }
            tmin = tmin.max(t0);
            tmax = tmax.min(t1);
            if tmin > tmax {
                return None;
            }
        }
        Some((tmin, tmax))
    }
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Möller–Trumbore ray-triangle intersection (double-sided).
pub fn ray_triangle(ray: &Ray, tri: &[Vec3; 3]) -> Option<f64> {
    let e1 = sub(tri[1], tri[0]);
    let e2 = sub(tri[2], tri[0]);
    let p = cross(ray.direction, e2);
    let det = dot(e1, p);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let tvec = sub(ray.origin, tri[0]);
    let u = dot(tvec, p) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let qvec = cross(tvec, e1);
    let v = dot(ray.direction, qvec) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = dot(e2, qvec) * inv;
    (t > 1e-12).then_some(t)
}

#[derive(Debug, Clone)]
struct BvhNode {
    bounds: Bounds,
    left: Option<usize>,
    right: Option<usize>,
    start: usize,
    count: usize,
}

/// Median-split BVH over indexed triangles with deterministic ordering.
#[derive(Debug, Clone)]
pub struct Bvh {
    nodes: Vec<BvhNode>,
    order: Vec<usize>,
}

impl Bvh {
    pub fn build(triangles: &[[Vec3; 3]]) -> Result<Self, NumericError> {
        if triangles.is_empty() {
            return Err(NumericError::EmptyMatrix);
        }
        let mut order: Vec<usize> = (0..triangles.len()).collect();
        let mut nodes = Vec::new();
        let root = Self::build_range(triangles, &mut order, &mut nodes, 0, triangles.len());
        debug_assert_eq!(root, 0);
        Ok(Self { nodes, order })
    }

    fn build_range(
        triangles: &[[Vec3; 3]],
        order: &mut [usize],
        nodes: &mut Vec<BvhNode>,
        start: usize,
        len: usize,
    ) -> usize {
        let idx = nodes.len();
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        for &ti in &order[start..start + len] {
            for v in triangles[ti] {
                for k in 0..3 {
                    min[k] = min[k].min(v[k]);
                    max[k] = max[k].max(v[k]);
                }
            }
        }
        let bounds = Bounds { min, max };
        nodes.push(BvhNode {
            bounds,
            left: None,
            right: None,
            start,
            count: len,
        });
        if len <= 4 {
            return idx;
        }
        let axis = (0..3)
            .max_by(|&a, &b| (max[a] - min[a]).total_cmp(&(max[b] - min[b])))
            .unwrap_or(0);
        let mid = 0.5 * (min[axis] + max[axis]);
        let mut left = 0;
        let mut right = len;
        while left < right {
            let t = triangles[order[start + left]];
            if t[0][axis] + t[1][axis] + t[2][axis] < 3.0 * mid {
                left += 1;
            } else {
                right -= 1;
                order.swap(start + left, start + right);
            }
        }
        if left == 0 || left == len {
            left = len / 2;
            order[start..start + len].sort_by(|&a, &b| {
                let ca = triangles[a][0][axis] + triangles[a][1][axis] + triangles[a][2][axis];
                let cb = triangles[b][0][axis] + triangles[b][1][axis] + triangles[b][2][axis];
                ca.total_cmp(&cb)
            });
        }
        let left_idx = Self::build_range(triangles, order, nodes, start, left);
        let right_idx = Self::build_range(triangles, order, nodes, start + left, len - left);
        nodes[idx].left = Some(left_idx);
        nodes[idx].right = Some(right_idx);
        nodes[idx].count = 0;
        idx
    }

    /// Closest hit along `ray`, or `None` when no triangle is intersected.
    pub fn intersect(&self, triangles: &[[Vec3; 3]], ray: &Ray) -> Option<Hit> {
        let mut stack = vec![0usize];
        let mut best: Option<Hit> = None;
        while let Some(idx) = stack.pop() {
            let node = &self.nodes[idx];
            if node.bounds.intersect_ray(ray).is_none() {
                continue;
            }
            if node.count > 0 {
                for &ti in &self.order[node.start..node.start + node.count] {
                    if let Some(t) = ray_triangle(ray, &triangles[ti]) {
                        if best.is_none_or(|b| t < b.t) {
                            best = Some(Hit {
                                t,
                                triangle: ti,
                                point: [
                                    ray.origin[0] + t * ray.direction[0],
                                    ray.origin[1] + t * ray.direction[1],
                                    ray.origin[2] + t * ray.direction[2],
                                ],
                            });
                        }
                    }
                }
            } else {
                if let Some(l) = node.left {
                    stack.push(l);
                }
                if let Some(r) = node.right {
                    stack.push(r);
                }
            }
        }
        best
    }
}

/// Mesh diagnostics: degenerate triangles, non-manifold edges and bounding box.
#[derive(Debug, Clone, PartialEq)]
pub struct MeshQuality {
    pub triangles: usize,
    pub degenerate: usize,
    pub boundary_edges: usize,
    pub non_manifold_edges: usize,
    pub bounds: Bounds,
}

pub fn mesh_quality(triangles: &[[Vec3; 3]]) -> Result<MeshQuality, NumericError> {
    let bounds = Bounds::from_triangles(triangles)?;
    let mut edge_count =
        std::collections::BTreeMap::<((u64, u64, u64), (u64, u64, u64)), usize>::new();
    let mut degenerate = 0;
    for tri in triangles {
        let n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]));
        if dot(n, n) < 1e-20 {
            degenerate += 1;
        }
        for (a, b) in [(0, 1), (1, 2), (2, 0)] {
            let mut key = (tri[a], tri[b]);
            if key.0 > key.1 {
                key = (key.1, key.0);
            }
            let k = (
                (key.0[0].to_bits(), key.0[1].to_bits(), key.0[2].to_bits()),
                (key.1[0].to_bits(), key.1[1].to_bits(), key.1[2].to_bits()),
            );
            *edge_count.entry(k).or_insert(0) += 1;
        }
    }
    let boundary_edges = edge_count.values().filter(|&&c| c == 1).count();
    let non_manifold_edges = edge_count.values().filter(|&&c| c > 2).count();
    Ok(MeshQuality {
        triangles: triangles.len(),
        degenerate,
        boundary_edges,
        non_manifold_edges,
        bounds,
    })
}

/// Marching tetrahedra on a regular `nx × ny × nz` grid (x fastest).
/// Decomposes each cell into 6 tetrahedra, guaranteeing a consistent,
/// watertight iso-surface without a 256-case lookup table.
pub fn marching_tetrahedra(
    values: &[f64],
    nx: usize,
    ny: usize,
    nz: usize,
    iso: f64,
) -> Result<Vec<[Vec3; 3]>, NumericError> {
    if nx < 2 || ny < 2 || nz < 2 || values.len() != nx * ny * nz {
        return Err(NumericError::DimensionMismatch);
    }
    let at = |x: usize, y: usize, z: usize| values[x + y * nx + z * nx * ny];
    let mut out = Vec::new();
    // 6 tetrahedra covering the unit cube (Kuhn triangulation).
    const TETS: [[usize; 4]; 6] = [
        [0, 1, 3, 7],
        [0, 1, 5, 7],
        [0, 4, 5, 7],
        [0, 4, 6, 7],
        [0, 2, 6, 7],
        [0, 2, 3, 7],
    ];
    for z in 0..nz - 1 {
        for y in 0..ny - 1 {
            for x in 0..nx - 1 {
                let corners = [
                    [x, y, z],
                    [x + 1, y, z],
                    [x, y + 1, z],
                    [x + 1, y + 1, z],
                    [x, y, z + 1],
                    [x + 1, y, z + 1],
                    [x, y + 1, z + 1],
                    [x + 1, y + 1, z + 1],
                ];
                let vals: [f64; 8] =
                    std::array::from_fn(|i| at(corners[i][0], corners[i][1], corners[i][2]));
                for tet in TETS {
                    let mut inside = Vec::new();
                    let mut outside = Vec::new();
                    for &i in &tet {
                        let p = [
                            corners[i][0] as f64,
                            corners[i][1] as f64,
                            corners[i][2] as f64,
                        ];
                        if vals[i] < iso {
                            inside.push((p, vals[i]));
                        } else {
                            outside.push((p, vals[i]));
                        }
                    }
                    let interp = |a: (Vec3, f64), b: (Vec3, f64)| -> Vec3 {
                        let denom = b.1 - a.1;
                        let t = if denom.abs() < 1e-15 {
                            0.5
                        } else {
                            (iso - a.1) / denom
                        };
                        [
                            a.0[0] + t * (b.0[0] - a.0[0]),
                            a.0[1] + t * (b.0[1] - a.0[1]),
                            a.0[2] + t * (b.0[2] - a.0[2]),
                        ]
                    };
                    match (inside.len(), outside.len()) {
                        (1, 3) => {
                            let a = inside[0];
                            let p = [
                                interp(a, outside[0]),
                                interp(a, outside[1]),
                                interp(a, outside[2]),
                            ];
                            out.push(p);
                        }
                        (3, 1) => {
                            let b = outside[0];
                            let p = [
                                interp(inside[0], b),
                                interp(inside[1], b),
                                interp(inside[2], b),
                            ];
                            out.push(p);
                        }
                        (2, 2) => {
                            let p0 = interp(inside[0], outside[0]);
                            let p1 = interp(inside[0], outside[1]);
                            let p2 = interp(inside[1], outside[0]);
                            let p3 = interp(inside[1], outside[1]);
                            out.push([p0, p1, p2]);
                            out.push([p1, p3, p2]);
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    Ok(out)
}

type Pt2 = [f64; 2];

fn circumcircle_contains(a: Pt2, b: Pt2, c: Pt2, p: Pt2) -> bool {
    let ax = a[0] - p[0];
    let ay = a[1] - p[1];
    let bx = b[0] - p[0];
    let by = b[1] - p[1];
    let cx = c[0] - p[0];
    let cy = c[1] - p[1];
    let det = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay)
        + (cx * cx + cy * cy) * (ax * by - bx * ay);
    // CCW triangle => inside when det > 0.
    let orient = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if orient >= 0.0 {
        det > 1e-12
    } else {
        det < -1e-12
    }
}

/// Bowyer-Watson 2D Delaunay triangulation of a point set.
/// Returns indexed triangles `(i, j, k)` in CCW order.
pub fn delaunay_2d(points: &[Pt2]) -> Result<Vec<[usize; 3]>, NumericError> {
    if points.len() < 3 {
        return Err(NumericError::EmptyMatrix);
    }
    let mut min = [f64::INFINITY; 2];
    let mut max = [f64::NEG_INFINITY; 2];
    for p in points {
        for k in 0..2 {
            min[k] = min[k].min(p[k]);
            max[k] = max[k].max(p[k]);
        }
    }
    let span = (max[0] - min[0]).max(max[1] - min[1]).max(1.0) * 20.0;
    let mid = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5];
    let mut pts = points.to_vec();
    let s0 = pts.len();
    pts.push([mid[0] - span, mid[1] - span]);
    let s1 = pts.len();
    pts.push([mid[0] + span, mid[1] - span]);
    let s2 = pts.len();
    pts.push([mid[0], mid[1] + span]);
    let mut tris = vec![[s0, s1, s2]];
    for i in 0..points.len() {
        let p = pts[i];
        let mut bad = Vec::new();
        for (t_idx, &t) in tris.iter().enumerate() {
            if circumcircle_contains(pts[t[0]], pts[t[1]], pts[t[2]], p) {
                bad.push(t_idx);
            }
        }
        let mut boundary: Vec<[usize; 2]> = Vec::new();
        for &t_idx in &bad {
            let t = tris[t_idx];
            for edge in [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]] {
                if let Some(pos) = boundary.iter().position(|&e| e == [edge[1], edge[0]]) {
                    boundary.swap_remove(pos);
                } else {
                    boundary.push(edge);
                }
            }
        }
        let mut next = Vec::with_capacity(tris.len() + boundary.len());
        for (t_idx, &t) in tris.iter().enumerate() {
            if !bad.contains(&t_idx) {
                next.push(t);
            }
        }
        for e in boundary {
            let orient = (pts[e[0]][0] - p[0]) * (pts[e[1]][1] - p[1])
                - (pts[e[0]][1] - p[1]) * (pts[e[1]][0] - p[0]);
            next.push(if orient >= 0.0 {
                [e[0], e[1], i]
            } else {
                [e[1], e[0], i]
            });
        }
        tris = next;
    }
    tris.retain(|t| t[0] < points.len() && t[1] < points.len() && t[2] < points.len());
    Ok(tris)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit_cube() -> Vec<[Vec3; 3]> {
        let v: Vec<Vec3> = vec![
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
            [1.0, 0.0, 1.0],
            [1.0, 1.0, 1.0],
            [0.0, 1.0, 1.0],
        ];
        let faces = [
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [0, 1, 5],
            [0, 5, 4],
            [2, 3, 7],
            [2, 7, 6],
            [1, 2, 6],
            [1, 6, 5],
            [0, 4, 7],
            [0, 7, 3],
        ];
        faces.iter().map(|&[a, b, c]| [v[a], v[b], v[c]]).collect()
    }

    #[test]
    fn bvh_finds_closest_hit_and_mesh_quality() {
        let tris = unit_cube();
        let q = mesh_quality(&tris).unwrap();
        assert_eq!(q.triangles, 12);
        assert_eq!(q.degenerate, 0);
        assert_eq!(q.boundary_edges, 0);
        assert_eq!(q.non_manifold_edges, 0);
        for k in 0..3 {
            assert!((q.bounds.min[k] - 0.0).abs() < 1e-12);
            assert!((q.bounds.max[k] - 1.0).abs() < 1e-12);
        }
        let bvh = Bvh::build(&tris).unwrap();
        let hit = bvh
            .intersect(
                &tris,
                &Ray {
                    origin: [0.5, 0.5, -2.0],
                    direction: [0.0, 0.0, 1.0],
                },
            )
            .unwrap();
        assert!((hit.t - 2.0).abs() < 1e-9);
        assert!((hit.point[2] - 0.0).abs() < 1e-9);
        let miss = bvh.intersect(
            &tris,
            &Ray {
                origin: [5.0, 5.0, 5.0],
                direction: [0.0, 0.0, 1.0],
            },
        );
        assert!(miss.is_none());
    }

    #[test]
    fn marching_tetrahedra_recovers_planar_isosurface() {
        let (nx, ny, nz) = (8, 8, 8);
        let values: Vec<f64> = (0..nz)
            .flat_map(|_z| {
                (0..ny).flat_map(move |y| (0..nx).map(move |x| x as f64 + 0.5 * y as f64))
            })
            .collect();
        let tris = marching_tetrahedra(&values, nx, ny, nz, 4.0).unwrap();
        assert!(!tris.is_empty());
        for tri in &tris {
            for p in tri {
                let residual = (p[0] + 0.5 * p[1] - 4.0).abs();
                assert!(
                    residual < 1e-9,
                    "off-surface point {p:?}, residual={residual}"
                );
            }
        }
    }

    #[test]
    fn delaunay_triangulates_square_with_correct_area() {
        let pts = vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0], [0.5, 0.5]];
        let tris = delaunay_2d(&pts).unwrap();
        assert_eq!(tris.len(), 4);
        let area: f64 = tris
            .iter()
            .map(|&[a, b, c]| {
                0.5 * ((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1])
                    - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]))
            })
            .sum();
        assert!((area - 1.0).abs() < 1e-9);
    }
}
