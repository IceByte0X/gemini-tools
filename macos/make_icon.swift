import AppKit
import CoreGraphics
import Foundation

// Renders a clean official-style Google Gemini 4-Color × LLM Hub Arcade macOS app icon:
// Pure luminous white macOS squircle + authentic 4-color Gemini sparkle
// (Red top #EA4335, Yellow left #FBBC05, Green bottom #34A853, Blue right #4285F4)
// + crisp golden Mario coin badge in the bottom-right corner to mark "Tools"
let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "/tmp/gemini_tools_icon_1024.png"
let size: CGFloat = 1024

let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()

guard let ctx = NSGraphicsContext.current?.cgContext else {
    fputs("No graphics context\n", stderr)
    exit(1)
}

let cs = CGColorSpaceCreateDeviceRGB()
let rect = CGRect(x: 0, y: 0, width: size, height: size)
let pad = size * 0.08
let box = rect.insetBy(dx: pad, dy: pad)
let corner = box.width * 0.228
let squircle = CGPath(roundedRect: box, cornerWidth: corner, cornerHeight: corner, transform: nil)
let center = CGPoint(x: size * 0.5, y: size * 0.5)

// 1. Clean pure white macOS squircle (matching official Gemini.app silhouette)
ctx.saveGState()
ctx.addPath(squircle)
ctx.clip()

let bgColors = [
    CGColor(colorSpace: cs, components: [1.0, 1.0, 1.0, 1.0])!,
    CGColor(colorSpace: cs, components: [0.965, 0.975, 0.992, 1.0])!
] as CFArray
if let bgGrad = CGGradient(colorsSpace: cs, colors: bgColors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(bgGrad, start: CGPoint(x: size * 0.5, y: size), end: CGPoint(x: size * 0.5, y: 0), options: [])
}
ctx.restoreGState()

// Ultra-subtle hairline around the pure white squircle (sleek macOS native look)
ctx.saveGState()
ctx.addPath(squircle)
ctx.setStrokeColor(CGColor(colorSpace: cs, components: [0.82, 0.85, 0.90, 0.36])!)
ctx.setLineWidth(size * 0.003)
ctx.strokePath()
ctx.restoreGState()

// 2. Authentic Google Gemini 4-Point Sparkle with smooth soft rounded tips
// Matches the real Gemini.app icon: Top = Red, Left = Yellow, Bottom = Green, Right = Blue
func geminiSparklePath(cx: CGFloat, cy: CGFloat, r: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let tipR = r * 0.055   // Soft rounded tip curvature (exact match to official icon)
    let waist = r * 0.285  // Concave curve control weight

    // Start just right of top tip
    p.move(to: CGPoint(x: cx - tipR * 0.65, y: cy + r - tipR * 0.55))
    // Top rounded cap
    p.addQuadCurve(
        to: CGPoint(x: cx + tipR * 0.65, y: cy + r - tipR * 0.55),
        control: CGPoint(x: cx, y: cy + r + tipR * 0.45)
    )
    // Top-right concave sweep
    p.addCurve(
        to: CGPoint(x: cx + r - tipR * 0.55, y: cy + tipR * 0.65),
        control1: CGPoint(x: cx + waist * 0.72, y: cy + waist * 1.15),
        control2: CGPoint(x: cx + waist * 1.15, y: cy + waist * 0.72)
    )
    // Right rounded cap
    p.addQuadCurve(
        to: CGPoint(x: cx + r - tipR * 0.55, y: cy - tipR * 0.65),
        control: CGPoint(x: cx + r + tipR * 0.45, y: cy)
    )
    // Bottom-right concave sweep
    p.addCurve(
        to: CGPoint(x: cx + tipR * 0.65, y: cy - r + tipR * 0.55),
        control1: CGPoint(x: cx + waist * 1.15, y: cy - waist * 0.72),
        control2: CGPoint(x: cx + waist * 0.72, y: cy - waist * 1.15)
    )
    // Bottom rounded cap
    p.addQuadCurve(
        to: CGPoint(x: cx - tipR * 0.65, y: cy - r + tipR * 0.55),
        control: CGPoint(x: cx, y: cy - r - tipR * 0.45)
    )
    // Bottom-left concave sweep
    p.addCurve(
        to: CGPoint(x: cx - r + tipR * 0.55, y: cy - tipR * 0.65),
        control1: CGPoint(x: cx - waist * 0.72, y: cy - waist * 1.15),
        control2: CGPoint(x: cx - waist * 1.15, y: cy - waist * 0.72)
    )
    // Left rounded cap
    p.addQuadCurve(
        to: CGPoint(x: cx - r + tipR * 0.55, y: cy + tipR * 0.65),
        control: CGPoint(x: cx - r - tipR * 0.45, y: cy)
    )
    // Top-left concave sweep
    p.addCurve(
        to: CGPoint(x: cx - tipR * 0.65, y: cy + r - tipR * 0.55),
        control1: CGPoint(x: cx - waist * 1.15, y: cy + waist * 0.72),
        control2: CGPoint(x: cx - waist * 0.72, y: cy + waist * 1.15)
    )
    p.closeSubpath()
    return p
}

func fillGoogle4ColorSparkle(ctx: CGContext, cx: CGFloat, cy: CGFloat, r: CGFloat) {
    let star = geminiSparklePath(cx: cx, cy: cy, r: r)
    ctx.saveGState()
    ctx.addPath(star)
    ctx.clip()

    // Base: Luminous pure Google Blue covering right half & center
    let blueBase = [
        CGColor(colorSpace: cs, components: [0.22, 0.54, 1.0, 1.0])!,
        CGColor(colorSpace: cs, components: [0.13, 0.46, 0.96, 1.0])!
    ] as CFArray
    if let bg = CGGradient(colorsSpace: cs, colors: blueBase, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            bg,
            start: CGPoint(x: cx + r * 0.8, y: cy + r * 0.6),
            end: CGPoint(x: cx - r * 0.4, y: cy - r * 0.6),
            options: []
        )
    }

    // Bottom lobe: Vivid saturated Google Green
    let greenRadial = [
        CGColor(colorSpace: cs, components: [0.07, 0.72, 0.33, 1.0])!,
        CGColor(colorSpace: cs, components: [0.18, 0.76, 0.34, 0.96])!,
        CGColor(colorSpace: cs, components: [0.24, 0.78, 0.36, 0.0])!
    ] as CFArray
    if let gGreen = CGGradient(colorsSpace: cs, colors: greenRadial, locations: [0.0, 0.48, 1.0]) {
        let pt = CGPoint(x: cx - r * 0.08, y: cy - r * 0.88)
        ctx.drawRadialGradient(gGreen, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 1.02, options: [])
    }

    // Top lobe: Vivid saturated Google Red
    let redRadial = [
        CGColor(colorSpace: cs, components: [0.98, 0.24, 0.20, 1.0])!,
        CGColor(colorSpace: cs, components: [0.96, 0.28, 0.22, 0.96])!,
        CGColor(colorSpace: cs, components: [0.96, 0.32, 0.24, 0.0])!
    ] as CFArray
    if let gRed = CGGradient(colorsSpace: cs, colors: redRadial, locations: [0.0, 0.46, 1.0]) {
        let pt = CGPoint(x: cx - r * 0.06, y: cy + r * 0.88)
        ctx.drawRadialGradient(gRed, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 0.98, options: [])
    }

    // Warm orange & bright lime edge bridges along left arcs (keeps left blend electric & clean)
    let orangeBridge = [
        CGColor(colorSpace: cs, components: [1.0, 0.48, 0.06, 0.92])!,
        CGColor(colorSpace: cs, components: [1.0, 0.48, 0.06, 0.0])!
    ] as CFArray
    if let gOrg = CGGradient(colorsSpace: cs, colors: orangeBridge, locations: [0.0, 1.0]) {
        let pt = CGPoint(x: cx - r * 0.52, y: cy + r * 0.38)
        ctx.drawRadialGradient(gOrg, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 0.56, options: [])
    }

    let limeBridge = [
        CGColor(colorSpace: cs, components: [0.54, 0.86, 0.14, 0.92])!,
        CGColor(colorSpace: cs, components: [0.54, 0.86, 0.14, 0.0])!
    ] as CFArray
    if let gLime = CGGradient(colorsSpace: cs, colors: limeBridge, locations: [0.0, 1.0]) {
        let pt = CGPoint(x: cx - r * 0.52, y: cy - r * 0.38)
        ctx.drawRadialGradient(gLime, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 0.56, options: [])
    }

    // Left lobe: Luminous Google Yellow (tight radius so it stays crisp gold without muddying center blue)
    let yellowRadial = [
        CGColor(colorSpace: cs, components: [1.0, 0.84, 0.0, 1.0])!,
        CGColor(colorSpace: cs, components: [1.0, 0.80, 0.02, 0.96])!,
        CGColor(colorSpace: cs, components: [1.0, 0.80, 0.02, 0.0])!
    ] as CFArray
    if let gYellow = CGGradient(colorsSpace: cs, colors: yellowRadial, locations: [0.0, 0.46, 1.0]) {
        let pt = CGPoint(x: cx - r * 0.92, y: cy)
        ctx.drawRadialGradient(gYellow, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 0.84, options: [])
    }

    // Luminous Google Blue sweep across right lobe + center (eliminates muddy middle!)
    let rightBlue = [
        CGColor(colorSpace: cs, components: [0.18, 0.52, 1.0, 1.0])!,
        CGColor(colorSpace: cs, components: [0.24, 0.56, 1.0, 0.88])!,
        CGColor(colorSpace: cs, components: [0.24, 0.56, 1.0, 0.0])!
    ] as CFArray
    if let gBlue = CGGradient(colorsSpace: cs, colors: rightBlue, locations: [0.0, 0.50, 1.0]) {
        let pt = CGPoint(x: cx + r * 0.46, y: cy)
        ctx.drawRadialGradient(gBlue, startCenter: pt, startRadius: 0, endCenter: pt, endRadius: r * 0.92, options: [])
    }

    ctx.restoreGState()
}

// Draw the main Gemini 4-color star (generous official proportions)
fillGoogle4ColorSparkle(ctx: ctx, cx: center.x - size * 0.012, cy: center.y + size * 0.012, r: box.width * 0.375)

// 3. Crisp Golden Mario Coin "Tools" Badge in bottom-right corner (LLM Hub Arcade sibling cue)
let badgeR = box.width * 0.132
let badgeCenter = CGPoint(x: box.maxX - badgeR * 1.28, y: box.minY + badgeR * 1.28)
let badgeRect = CGRect(x: badgeCenter.x - badgeR, y: badgeCenter.y - badgeR, width: badgeR * 2, height: badgeR * 2)

// White halo ring separating the coin from the icon
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -size * 0.012), blur: size * 0.025, color: CGColor(colorSpace: cs, components: [0.12, 0.13, 0.15, 0.28])!)
ctx.setFillColor(CGColor(colorSpace: cs, components: [1.0, 1.0, 1.0, 1.0])!)
ctx.fillEllipse(in: badgeRect.insetBy(dx: -size * 0.014, dy: -size * 0.014))
ctx.restoreGState()

// Golden coin fill
ctx.saveGState()
ctx.addEllipse(in: badgeRect)
ctx.clip()
let coinGradColors = [
    CGColor(colorSpace: cs, components: [1.0, 0.92, 0.44, 1.0])!,
    CGColor(colorSpace: cs, components: [0.98, 0.73, 0.04, 1.0])!,
    CGColor(colorSpace: cs, components: [0.85, 0.47, 0.02, 1.0])!
] as CFArray
if let cg = CGGradient(colorsSpace: cs, colors: coinGradColors, locations: [0.0, 0.55, 1.0]) {
    ctx.drawLinearGradient(cg, start: CGPoint(x: badgeRect.minX, y: badgeRect.maxY), end: CGPoint(x: badgeRect.maxX, y: badgeRect.minY), options: [])
}
ctx.restoreGState()

// Coin dark arcade outline
ctx.setStrokeColor(CGColor(colorSpace: cs, components: [0.47, 0.21, 0.06, 1.0])!)
ctx.setLineWidth(size * 0.010)
ctx.strokeEllipse(in: badgeRect)

// Classic Mario Coin center vertical slot
let slotW = badgeR * 0.28
let slotH = badgeR * 0.96
let slotRect = CGRect(x: badgeCenter.x - slotW * 0.5, y: badgeCenter.y - slotH * 0.5, width: slotW, height: slotH)
let slotPath = CGPath(roundedRect: slotRect, cornerWidth: slotW * 0.35, cornerHeight: slotW * 0.35, transform: nil)
ctx.setFillColor(CGColor(colorSpace: cs, components: [1.0, 0.97, 0.78, 0.95])!)
ctx.addPath(slotPath)
ctx.fillPath()
ctx.setStrokeColor(CGColor(colorSpace: cs, components: [0.64, 0.32, 0.04, 0.95])!)
ctx.setLineWidth(size * 0.006)
ctx.addPath(slotPath)
ctx.strokePath()

img.unlockFocus()

guard let tiff = img.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]) else {
    fputs("Failed to render icon PNG\n", stderr)
    exit(1)
}
try png.write(to: URL(fileURLWithPath: outPath))
