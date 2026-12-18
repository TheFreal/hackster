import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:spotify_sdk/spotify_sdk.dart';

import '../theme.dart';

/// Camera viewfinder with a sweeping laser, plus the song that was just
/// played (shown only after the round is over, so it never spoils).
class ScanScreen extends StatefulWidget {
  const ScanScreen({
    super.key,
    required this.onDetect,
    required this.keepAwake,
    required this.onToggleKeepAwake,
    this.justPlayed,
    this.justPlayedImage,
  });

  final void Function(BarcodeCapture capture) onDetect;
  final bool keepAwake;
  final VoidCallback onToggleKeepAwake;
  final Track? justPlayed;
  final Uint8List? justPlayedImage;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen>
    with SingleTickerProviderStateMixin {
  // MobileScanner disposes this controller when it leaves the tree.
  final MobileScannerController _scanner = MobileScannerController();

  late final AnimationController _laser = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1300),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _laser.value = 0.5;
      _laser.stop();
    } else if (!_laser.isAnimating) {
      _laser.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _laser.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    final finder = math.min(m.contentWidth, m.height * 0.48);
    final torch = _torchButton();
    return SafeArea(
      child: Padding(
        padding:
            EdgeInsets.fromLTRB(m.sidePadding, m(24), m.sidePadding, m(28)),
        child: Column(
          children: [
            const Spacer(),
            Text(
              'Scan the next card',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontFamily: NeonFonts.display,
                fontSize: m(28),
                color: NeonColors.text,
              ),
            ),
            SizedBox(height: m(24)),
            SizedBox(
              width: finder,
              height: finder,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(m(24)),
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    const ColoredBox(color: NeonColors.surface),
                    MobileScanner(
                      controller: _scanner,
                      onDetect: widget.onDetect,
                      errorBuilder: (context, error, _) => _CameraError(
                        message: error.errorCode ==
                                MobileScannerErrorCode.permissionDenied
                            ? 'Camera access is off.\nAllow it in the system settings.'
                            : 'The camera could not start.\nClose other camera apps and reopen Hackster.',
                      ),
                    ),
                    AnimatedBuilder(
                      animation: _laser,
                      builder: (context, _) => CustomPaint(
                        painter: _ViewfinderPainter(
                          laser: Curves.easeInOut.transform(_laser.value),
                          blink: 0.55 + 0.45 * _laser.value,
                          scale: m.scale,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            SizedBox(height: m(20)),
            Text(
              'Hold the QR side in the frame.\nThe song starts once it\'s read.',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: m(15),
                height: 1.6,
                color: NeonColors.textMuted,
              ),
            ),
            const Spacer(),
            if (widget.justPlayed != null) ...[
              _JustPlayed(
                track: widget.justPlayed!,
                image: widget.justPlayedImage,
              ),
              SizedBox(height: m(16)),
            ],
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                NeonRoundButton(
                  tooltip:
                      widget.keepAwake ? 'Keep awake: on' : 'Keep awake: off',
                  active: widget.keepAwake,
                  onPressed: widget.onToggleKeepAwake,
                  child: Icon(widget.keepAwake
                      ? Icons.light_mode_rounded
                      : Icons.bedtime_outlined),
                ),
                torch,
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _torchButton() {
    return ValueListenableBuilder<bool?>(
      valueListenable: _scanner.hasTorchState,
      builder: (context, hasTorch, _) {
        if (hasTorch != true) return const SizedBox.shrink();
        return ValueListenableBuilder<TorchState>(
          valueListenable: _scanner.torchState,
          builder: (context, torch, _) => NeonRoundButton(
            tooltip: 'Torch',
            active: torch == TorchState.on,
            onPressed: _scanner.toggleTorch,
            child: Icon(
              torch == TorchState.on
                  ? Icons.flashlight_on_rounded
                  : Icons.flashlight_off_rounded,
            ),
          ),
        );
      },
    );
  }
}

class _CameraError extends StatelessWidget {
  const _CameraError({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    return ColoredBox(
      color: NeonColors.surface,
      child: Center(
        child: Padding(
          padding: EdgeInsets.all(m(24)),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.no_photography_outlined,
                  color: NeonColors.accent, size: m(40)),
              SizedBox(height: m(14)),
              Text(
                message,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: m(14),
                  height: 1.5,
                  color: NeonColors.textMuted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _JustPlayed extends StatelessWidget {
  const _JustPlayed({required this.track, this.image});

  final Track track;
  final Uint8List? image;

  @override
  Widget build(BuildContext context) {
    final m = NeonMetrics.of(context);
    final artist = track.artists.isNotEmpty ? track.artists.first.name : null;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 500),
      curve: Curves.easeOutCubic,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child:
            Transform.translate(offset: Offset(0, 18 * (1 - t)), child: child),
      ),
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: m(16), vertical: m(12)),
        decoration: BoxDecoration(
          color: NeonColors.surface,
          borderRadius: BorderRadius.circular(m(18)),
          border: Border.all(color: NeonColors.outline),
        ),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: SizedBox(
                width: m(48),
                height: m(48),
                child: image != null
                    ? Image.memory(image!, fit: BoxFit.cover)
                    : ColoredBox(
                        color: NeonColors.deep,
                        child: Icon(Icons.album_rounded,
                            color: NeonColors.accent, size: m(24)),
                      ),
              ),
            ),
            SizedBox(width: m(14)),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'JUST PLAYED',
                    style: TextStyle(
                      fontSize: m(11),
                      letterSpacing: 2,
                      color: NeonColors.textFaint,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    artist != null ? '${track.name} · $artist' : track.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: m(14),
                      fontWeight: FontWeight.w700,
                      color: NeonColors.text,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Corner brackets and the laser line drawn over the camera image.
class _ViewfinderPainter extends CustomPainter {
  _ViewfinderPainter({
    required this.laser,
    required this.blink,
    required this.scale,
  });

  final double laser;
  final double blink;
  final double scale;

  @override
  void paint(Canvas canvas, Size size) {
    final inset = 14.0 * scale, arm = 44.0 * scale, radius = 10.0 * scale;
    final bracket = Paint()
      ..color = NeonColors.accent.withOpacity(blink)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4 * scale
      ..strokeCap = StrokeCap.round;

    void corner(double x, double y, double dx, double dy) {
      final path = Path()
        ..moveTo(x, y + dy * arm)
        ..lineTo(x, y + dy * radius)
        ..quadraticBezierTo(x, y, x + dx * radius, y)
        ..lineTo(x + dx * arm, y);
      canvas.drawPath(path, bracket);
    }

    corner(inset, inset, 1, 1);
    corner(size.width - inset, inset, -1, 1);
    corner(inset, size.height - inset, 1, -1);
    corner(size.width - inset, size.height - inset, -1, -1);

    final y = size.height * (0.08 + 0.8 * laser);
    final line = Rect.fromLTRB(
        18 * scale, y - 1.5 * scale, size.width - 18 * scale, y + 1.5 * scale);
    canvas.drawRect(
      line.inflate(6),
      Paint()
        ..color = NeonColors.accent.withOpacity(0.35)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 10),
    );
    canvas.drawRect(line, Paint()..color = NeonColors.accent);
  }

  @override
  bool shouldRepaint(_ViewfinderPainter old) =>
      old.laser != laser || old.blink != blink || old.scale != scale;
}
