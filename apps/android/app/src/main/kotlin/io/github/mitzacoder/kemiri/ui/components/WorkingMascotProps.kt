package io.github.mitzacoder.kemiri.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.res.painterResource
import io.github.mitzacoder.kemiri.R

/** The same generated prop artwork and master-coordinate pivots serve chat and task rows. */
internal class WorkingMascotProps(
    private val pencil: Painter, private val marks: Painter?,
    private val sparkLeft: Painter?, private val sparkRight: Painter?,
) {
    fun draw(scope: DrawScope, pose: MascotPose) = with(scope) {
        val canvasSize = size
        val unit = size.width / 780f
        fun pivot(part: WorkingProp) = Offset((part.originX - 122f) * unit, (part.originY - 115f) * unit)
        if (pose.pencilOpacity > 0f) translate(pose.pencilX * unit, pose.pencilY * unit) {
            rotate(pose.pencilRotation, pivot(WorkingProp.Pencil)) { with(pencil) { draw(canvasSize, alpha = pose.pencilOpacity) } }
        }
        if (marks != null && pose.markOpacity > 0f && pose.markScale > 0f) {
            scale(pose.markScale, 1f, pivot(WorkingProp.Marks)) { with(marks) { draw(canvasSize, alpha = pose.markOpacity) } }
        }
        if (sparkLeft != null && pose.sparkLeftScale > 0f) {
            scale(pose.sparkLeftScale, pose.sparkLeftScale, pivot(WorkingProp.SparkLeft)) { with(sparkLeft) { draw(canvasSize) } }
        }
        if (sparkRight != null && pose.sparkRightScale > 0f) {
            scale(pose.sparkRightScale, pose.sparkRightScale, pivot(WorkingProp.SparkRight)) { with(sparkRight) { draw(canvasSize) } }
        }
    }
}

@Composable internal fun workingMascotProps(detailed: Boolean) = WorkingMascotProps(
    painterResource(if (detailed) WorkingProp.Pencil.drawable else R.drawable.ic_mascot_pencil_small),
    if (detailed) painterResource(WorkingProp.Marks.drawable) else null,
    if (detailed) painterResource(WorkingProp.SparkLeft.drawable) else null,
    if (detailed) painterResource(WorkingProp.SparkRight.drawable) else null,
)
