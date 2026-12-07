package com.aistudio.gestocam.vnxrkq.ui.screens.sheets

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.TouchApp
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import java.util.Locale
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aistudio.gestocam.vnxrkq.R
import com.aistudio.gestocam.vnxrkq.model.DetectorTelemetry
import com.aistudio.gestocam.vnxrkq.model.WandPointerMode
import com.aistudio.gestocam.vnxrkq.ui.MainUiState
import com.aistudio.gestocam.vnxrkq.ui.screens.LiquidGlassCard
import com.aistudio.gestocam.vnxrkq.ui.theme.LocalGestoColors

@Composable
internal fun BackgroundControlCard(
  uiState: MainUiState,
  hasNotificationPermission: Boolean,
  onToggleBackground: (Boolean) -> Unit,
) {
  val gestoColors = LocalGestoColors.current
  LiquidGlassCard(
    borderAccentColor = if (uiState.isBackgroundRunning) gestoColors.signalGreen else null,
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().padding(horizontal = 15.dp, vertical = 11.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Box(
        modifier =
          Modifier.size(38.dp)
            .clip(CircleShape)
            .background(
              if (uiState.isBackgroundRunning) gestoColors.signalGreen.copy(alpha = 0.15f)
              else Color.White.copy(alpha = 0.06f)
            )
            .border(
              1.dp,
              if (uiState.isBackgroundRunning) gestoColors.signalGreen.copy(alpha = 0.36f)
              else Color.White.copy(alpha = 0.14f),
              CircleShape,
            ),
        contentAlignment = Alignment.Center,
      ) {
        Icon(
          imageVector = Icons.Rounded.Layers,
          contentDescription = null,
          tint =
            if (uiState.isBackgroundRunning) gestoColors.signalGreen
            else MaterialTheme.colorScheme.primary,
        )
      }
      Spacer(modifier = Modifier.width(12.dp))
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = stringResource(R.string.bg_control_title),
          style = MaterialTheme.typography.titleSmall,
        )
        Text(
          text =
            when {
              uiState.isBackgroundRunning && !uiState.isAccessibilityEnabled ->
                stringResource(R.string.bg_control_missing_accessibility_warning)
              uiState.isBackgroundRunning && !hasNotificationPermission ->
                stringResource(R.string.bg_control_active_minimal)
              uiState.isBackgroundRunning -> stringResource(R.string.bg_control_active_minimal)
              uiState.isAccessibilityEnabled -> stringResource(R.string.bg_control_idle)
              else -> stringResource(R.string.bg_control_requires_accessibility)
            },
          style = MaterialTheme.typography.bodySmall,
          color =
            if (
              uiState.isBackgroundRunning &&
                (!uiState.isAccessibilityEnabled || !hasNotificationPermission)
            ) {
              gestoColors.amberPulse
            } else {
              MaterialTheme.colorScheme.onSurfaceVariant
            },
        )
      }
      Switch(
        checked = uiState.isBackgroundRunning,
        onCheckedChange = onToggleBackground,
        colors =
          SwitchDefaults.colors(
            checkedThumbColor = Color(0xFF09090B),
            checkedTrackColor = Color(0xFFF5F5F7),
            checkedBorderColor = Color.White.copy(alpha = 0.85f),
            uncheckedThumbColor = Color(0xFFD6D3CB),
            uncheckedTrackColor = Color.White.copy(alpha = 0.1f),
            uncheckedBorderColor = Color.White.copy(alpha = 0.18f),
          ),
        modifier = Modifier.testTag("background_service_switch"),
      )
    }
  }
}

@Composable
internal fun WandPointerModeCard(
  selectedMode: WandPointerMode,
  isWandActive: Boolean,
  onSelectMode: (WandPointerMode) -> Unit,
) {
  val gestoColors = LocalGestoColors.current
  LiquidGlassCard(
    borderAccentColor = if (isWandActive) gestoColors.signalGreen else null,
    modifier = Modifier.fillMaxWidth().testTag("wand_pointer_card"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(horizontal = 15.dp, vertical = 13.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          modifier =
            Modifier.size(34.dp)
              .clip(CircleShape)
              .background(
                if (isWandActive) gestoColors.signalGreen.copy(alpha = 0.16f)
                else Color.White.copy(alpha = 0.06f)
              )
              .border(
                1.dp,
                if (isWandActive) gestoColors.signalGreen.copy(alpha = 0.38f)
                else Color.White.copy(alpha = 0.14f),
                CircleShape,
              ),
          contentAlignment = Alignment.Center,
        ) {
          Icon(
            imageVector = Icons.Rounded.TouchApp,
            contentDescription = null,
            tint =
              if (isWandActive) gestoColors.signalGreen
              else MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(18.dp),
          )
        }
        Spacer(modifier = Modifier.width(10.dp))
        Text(
          text = stringResource(R.string.wand_card_title),
          style = MaterialTheme.typography.titleSmall,
        )
      }

      Row(
        modifier =
          Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Color.White.copy(alpha = 0.045f))
            .border(1.dp, Color.White.copy(alpha = 0.11f), RoundedCornerShape(16.dp))
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
      ) {
        WandPointerMode.entries.forEach { mode ->
          val isSelected = selectedMode == mode
          val label =
            when (mode) {
              WandPointerMode.AUTO_WAND -> stringResource(R.string.wand_mode_auto_short)
              WandPointerMode.ALWAYS_ON -> stringResource(R.string.wand_mode_fixed_short)
              WandPointerMode.OFF -> stringResource(R.string.wand_mode_off_short)
            }
          val pillShape = RoundedCornerShape(12.dp)
          Box(
            contentAlignment = Alignment.Center,
            modifier =
              Modifier.weight(1f)
                .heightIn(min = 48.dp)
                .clip(pillShape)
                .then(
                  if (isSelected) {
                    Modifier.background(
                        Brush.verticalGradient(
                          listOf(Color.White.copy(alpha = 0.2f), Color.White.copy(alpha = 0.09f))
                        ),
                        pillShape,
                      )
                      .border(1.dp, Color.White.copy(alpha = 0.28f), pillShape)
                  } else {
                    Modifier
                  }
                )
                .semantics(mergeDescendants = true) {
                  role = Role.RadioButton
                  selected = isSelected
                }
                .clickable { onSelectMode(mode) }
                .padding(horizontal = 8.dp, vertical = 8.dp)
                .testTag("wand_mode_${mode.name.lowercase()}"),
          ) {
            Text(
              text = label,
              style = MaterialTheme.typography.labelMedium,
              color = if (isSelected) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
        }
      }

      Text(
        text = selectedMode.description,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

@Composable
internal fun EngineDiagnosticsCard(
  telemetry: DetectorTelemetry,
  modifier: Modifier = Modifier,
) {
  val formatMs: (Float) -> String = { ms ->
    if (ms > 0f && ms.isFinite()) "${String.format(Locale.US, "%.1f", ms)} ms" else "— ms"
  }
  val standbyLabel = stringResource(R.string.engine_diag_standby)
  val engineLabel =
    telemetry.activeDelegate?.let { delegate -> "MediaPipe · $delegate" }
      ?: if (telemetry.isMediaPipeActive) "MediaPipe" else standbyLabel

  LiquidGlassCard(
    modifier = modifier.fillMaxWidth().testTag("engine_diagnostics_card"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(horizontal = 15.dp, vertical = 12.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          modifier =
            Modifier.size(34.dp)
              .clip(CircleShape)
              .background(Color.White.copy(alpha = 0.06f))
              .border(1.dp, Color.White.copy(alpha = 0.14f), CircleShape),
          contentAlignment = Alignment.Center,
        ) {
          Icon(
            imageVector = Icons.Rounded.Speed,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(18.dp),
          )
        }
        Spacer(modifier = Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
          Text(
            text = stringResource(R.string.engine_diag_title),
            style = MaterialTheme.typography.titleSmall,
          )
          Text(
            text = engineLabel,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
        Text(
          text =
            stringResource(
              R.string.engine_diag_fps_desc,
              telemetry.fps,
              telemetry.droppedFramesCount,
            ),
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        val tileShape = RoundedCornerShape(14.dp)
        listOf(
          "p50" to formatMs(telemetry.inferenceLatencyP50Ms),
          "p95" to formatMs(telemetry.inferenceLatencyP95Ms),
          "p99" to formatMs(telemetry.inferenceLatencyP99Ms),
        ).forEach { (label, value) ->
          Box(
            modifier =
              Modifier.weight(1f)
                .clip(tileShape)
                .background(Color.White.copy(alpha = 0.045f), tileShape)
                .border(1.dp, Color.White.copy(alpha = 0.11f), tileShape),
          ) {
            Column(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
              verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
              Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
              Text(
                text = value,
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
            }
          }
        }
      }
    }
  }
}
