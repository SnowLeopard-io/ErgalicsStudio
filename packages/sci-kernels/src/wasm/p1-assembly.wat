;; ==========================================================================
;; Ergalics FEM — WASM P1 triangle assembly kernel (relaxed SIMD)
;;
;; Assembles the COO triplets of the P1 Laplace stiffness matrix over a
;; planar triangle mesh (Poisson with unit conductivity, exactly the hot loop
;; of `assemblePoissonSystem`). Per element:
;;
;;   det  = (bx-ax)(cy-ay) - (by-ay)(cx-ax)          (twice the signed area)
;;   g_i  = ((y_j - y_k), (x_k - x_j)) / det          (basis gradients)
;;   K_ij = (det / 2) * (g_i · g_j)
;;
;; The nine unique stiffness entries are computed with `f32x4.relaxed_madd`
;; (fused-multiply-add with relaxed precision, the relaxed-SIMD proposal) on
;; packed gradient vectors, keeping the per-element inner loop tiny and
;; f32-throughput bound.
;;
;; Memory contract (all caller-managed, little-endian):
;;   nodesPtr   f32  2·n            flat coordinates
;;   elemsPtr   i32  3·count        0-based node indices per triangle
;;   outPtr     i32  9·count rows, then 9·count cols (i32), then 9·count vals (f32)
;;   scratchPtr f32  8              8 floats of scratch for vector packing
;;
;; `assemble` returns the triplet count (9·count).
;; ==========================================================================

(module
  (memory (export "memory") 1)

  (func $assemble (export "assemble")
    (param $nodesPtr i32)
    (param $elemsPtr i32)
    (param $count i32)
    (param $outPtr i32)
    (param $scratchPtr i32)
    (result i32)

    (local $e i32)
    (local $a i32) (local $b i32) (local $c i32)
    (local $ax f32) (local $ay f32) (local $bx f32) (local $by f32) (local $cx f32) (local $cy f32)
    (local $det f32) (local $halfDet f32)
    (local $gax f32) (local $gay f32) (local $gbx f32) (local $gby f32) (local $gcx f32) (local $gcy f32)
    (local $va v128) (local $vb v128) (local $vc v128)
    (local $d1 v128) (local $d2 v128) (local $ab2 v128) (local $ac2 v128) (local $bc2 v128)
    (local $rowsPtr i32) (local $colsPtr i32) (local $valsPtr i32) (local $base i32)
    (local $zero v128)

    ;; Output regions: rows (i32·6e), cols (i32·6e), vals (f32·6e).
    (local.set $rowsPtr (local.get $outPtr))
    (local.set $colsPtr (i32.add (local.get $outPtr) (i32.mul (local.get $count) (i32.const 24))))
    (local.set $valsPtr (i32.add (local.get $colsPtr) (i32.mul (local.get $count) (i32.const 24))))
    (local.set $zero (f32x4.splat (f32.const 0)))
    (local.set $e (i32.const 0))

    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $e) (local.get $count)))

        ;; Element node indices (i32, stride 12 bytes).
        (local.set $a (i32.load (i32.add (local.get $elemsPtr) (i32.mul (local.get $e) (i32.const 12)))))
        (local.set $b (i32.load offset=4 (i32.add (local.get $elemsPtr) (i32.mul (local.get $e) (i32.const 12)))))
        (local.set $c (i32.load offset=8 (i32.add (local.get $elemsPtr) (i32.mul (local.get $e) (i32.const 12)))))

        ;; Coordinates (f32 pairs, stride 8 bytes).
        (local.set $ax (f32.load (i32.add (local.get $nodesPtr) (i32.mul (local.get $a) (i32.const 8)))))
        (local.set $ay (f32.load offset=4 (i32.add (local.get $nodesPtr) (i32.mul (local.get $a) (i32.const 8)))))
        (local.set $bx (f32.load (i32.add (local.get $nodesPtr) (i32.mul (local.get $b) (i32.const 8)))))
        (local.set $by (f32.load offset=4 (i32.add (local.get $nodesPtr) (i32.mul (local.get $b) (i32.const 8)))))
        (local.set $cx (f32.load (i32.add (local.get $nodesPtr) (i32.mul (local.get $c) (i32.const 8)))))
        (local.set $cy (f32.load offset=4 (i32.add (local.get $nodesPtr) (i32.mul (local.get $c) (i32.const 8)))))

        ;; Twice the signed area. The element multiplier uses the ABSOLUTE
        ;; value: clockwise triangles have det < 0 and K = |det|/2 · (g·g)
        ;; with gradients divided by the signed det stays positive-definite
        ;; regardless of node orientation.
        (local.set $det
          (f32.sub
            (f32.mul (f32.sub (local.get $bx) (local.get $ax)) (f32.sub (local.get $cy) (local.get $ay)))
            (f32.mul (f32.sub (local.get $by) (local.get $ay)) (f32.sub (local.get $cx) (local.get $ax)))))
        (local.set $halfDet (f32.mul (f32.const 0.5) (f32.abs (local.get $det))))

        ;; Basis gradients (each divided by det).
        (local.set $gax (f32.div (f32.sub (local.get $by) (local.get $cy)) (local.get $det)))
        (local.set $gay (f32.div (f32.sub (local.get $cx) (local.get $bx)) (local.get $det)))
        (local.set $gbx (f32.div (f32.sub (local.get $cy) (local.get $ay)) (local.get $det)))
        (local.set $gby (f32.div (f32.sub (local.get $ax) (local.get $cx)) (local.get $det)))
        (local.set $gcx (f32.div (f32.sub (local.get $ay) (local.get $by)) (local.get $det)))
        (local.set $gcy (f32.div (f32.sub (local.get $bx) (local.get $ax)) (local.get $det)))

        ;; Pack [gax, gay, gbx, gby] / [gbx, gby, gcx, gcy] / [gcx, gcy, 0, 0].
        (f32.store (local.get $scratchPtr) (local.get $gax))
        (f32.store offset=4 (local.get $scratchPtr) (local.get $gay))
        (f32.store offset=8 (local.get $scratchPtr) (local.get $gbx))
        (f32.store offset=12 (local.get $scratchPtr) (local.get $gby))
        (f32.store offset=16 (local.get $scratchPtr) (local.get $gcx))
        (f32.store offset=20 (local.get $scratchPtr) (local.get $gcy))
        (f32.store offset=24 (local.get $scratchPtr) (f32.const 0))
        (f32.store offset=28 (local.get $scratchPtr) (f32.const 0))
        (local.set $va (v128.load (local.get $scratchPtr)))
        (local.set $vb (v128.load offset=8 (local.get $scratchPtr)))
        (local.set $vc (v128.load offset=16 (local.get $scratchPtr)))

        ;; Gram products with the relaxed fused-multiply-add:
        ;;   d1  = va*va = [gax², gay², gbx², gby²]
        ;;   d2  = vb*vb = [gbx², gby², gcx², gcy²]
        ;;   ab2 = va*vb lanes 0-1, ac2 = va*vc lanes 0-1, bc2 = vb*vc lanes 0-1
        (local.set $d1 (f32x4.relaxed_madd (local.get $va) (local.get $va) (local.get $zero)))
        (local.set $d2 (f32x4.relaxed_madd (local.get $vb) (local.get $vb) (local.get $zero)))
        (local.set $ab2 (f32x4.relaxed_madd (local.get $va) (local.get $vb) (local.get $zero)))
        (local.set $ac2 (f32x4.relaxed_madd (local.get $va) (local.get $vc) (local.get $zero)))
        (local.set $bc2 (f32x4.relaxed_madd (local.get $vb) (local.get $vc) (local.get $zero)))

        ;; Nine triplets: 3 diagonals + both symmetric partners of each
        ;; off-diagonal pair, so the COO stream reduces to a symmetric CSR.
        (local.set $base (i32.add (local.get $rowsPtr) (i32.mul (local.get $e) (i32.const 36))))
        (i32.store (local.get $base) (local.get $a))
        (i32.store offset=4 (local.get $base) (local.get $b))
        (i32.store offset=8 (local.get $base) (local.get $c))
        (i32.store offset=12 (local.get $base) (local.get $a))
        (i32.store offset=16 (local.get $base) (local.get $a))
        (i32.store offset=20 (local.get $base) (local.get $b))
        (i32.store offset=24 (local.get $base) (local.get $b))
        (i32.store offset=28 (local.get $base) (local.get $c))
        (i32.store offset=32 (local.get $base) (local.get $c))

        (local.set $base (i32.add (local.get $colsPtr) (i32.mul (local.get $e) (i32.const 36))))
        (i32.store (local.get $base) (local.get $a))
        (i32.store offset=4 (local.get $base) (local.get $b))
        (i32.store offset=8 (local.get $base) (local.get $c))
        (i32.store offset=12 (local.get $base) (local.get $b))
        (i32.store offset=16 (local.get $base) (local.get $c))
        (i32.store offset=20 (local.get $base) (local.get $c))
        (i32.store offset=24 (local.get $base) (local.get $a))
        (i32.store offset=28 (local.get $base) (local.get $a))
        (i32.store offset=32 (local.get $base) (local.get $b))

        (local.set $base (i32.add (local.get $valsPtr) (i32.mul (local.get $e) (i32.const 36))))
        (f32.store (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $d1)) (f32x4.extract_lane 1 (local.get $d1)))))
        (f32.store offset=4 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 2 (local.get $d1)) (f32x4.extract_lane 3 (local.get $d1)))))
        (f32.store offset=8 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 2 (local.get $d2)) (f32x4.extract_lane 3 (local.get $d2)))))
        (f32.store offset=12 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $ab2)) (f32x4.extract_lane 1 (local.get $ab2)))))
        (f32.store offset=16 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $ac2)) (f32x4.extract_lane 1 (local.get $ac2)))))
        (f32.store offset=20 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $bc2)) (f32x4.extract_lane 1 (local.get $bc2)))))
        (f32.store offset=24 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $ab2)) (f32x4.extract_lane 1 (local.get $ab2)))))
        (f32.store offset=28 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $ac2)) (f32x4.extract_lane 1 (local.get $ac2)))))
        (f32.store offset=32 (local.get $base)
          (f32.mul (local.get $halfDet)
            (f32.add (f32x4.extract_lane 0 (local.get $bc2)) (f32x4.extract_lane 1 (local.get $bc2)))))

        (local.set $e (i32.add (local.get $e) (i32.const 1)))
        (br $next)
      ))

    (i32.mul (local.get $count) (i32.const 9))
  )
)
