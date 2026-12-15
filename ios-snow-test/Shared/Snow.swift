// Snow that keeps falling in a widget, with public API only.
//
// A widget is drawn once and then left alone, but iOS keeps timer text counting by
// itself. Every flake here is drawn by a line of timer text set in a GardenSnow font:
// the two seconds digits join into one glyph, and that glyph is a frame of snow.

import SwiftUI

private let px: CGFloat = 2.0 / 3.0   // one art pixel in points, in small and medium widgets
private let sky: CGFloat = 106        // points from the top edge down to the horizon

/// Font, art pixels fallen per 2 s, colour: the site's three depths, the far one at two speeds.
private let layers: [(font: String, fall: Int, color: Color)] = [
    ("GardenSnowFar1", 3, Color(red: 0.788, green: 0.827, blue: 0.941)),
    ("GardenSnowFar2", 4, Color(red: 0.788, green: 0.827, blue: 0.941)),
    ("GardenSnowMid", 6, Color(red: 0.933, green: 0.949, blue: 1)),
    ("GardenSnowNear", 10, .white),
]

/// One line of timer text over the sky, cut off at the horizon.
private struct Tick: View {
    let font: String
    let start: Date
    let width: CGFloat
    var push: CGFloat = 0

    var body: some View {
        Text(start, style: .timer)
            .font(.custom(font, fixedSize: 64 * px))   // the fonts are drawn 64 art pixels to the em
            .lineLimit(1)
            .fixedSize()                                // its own size, so iOS never shortens it with "…"
            .offset(y: push)
            .frame(width: width, height: sky, alignment: .bottomLeading)
            .clipped()
    }
}

/// A frame glyph stays for 2 s, so one line alone would hop. Each layer has one line per
/// pixel it falls in 2 s, started a slot apart and pushed one pixel further down each.
/// Two blinking blocks (also timer text) are both solid only during that line's slot.
private struct Snow: View {
    let base: Date
    let width: CGFloat

    var body: some View {
        ZStack {
            ForEach(layers.indices, id: \.self) { i in
                let layer = layers[i]
                let slot = 2.0 / Double(layer.fall)
                ForEach(0..<layer.fall, id: \.self) { j in
                    let from = Double(j) * slot
                    Tick(font: layer.font, start: base.addingTimeInterval(from), width: width, push: CGFloat(j) * px)
                        .foregroundStyle(layer.color)
                        .mask { Tick(font: "GardenSnowBlink", start: base.addingTimeInterval(from), width: width) }
                        .mask { Tick(font: "GardenSnowBlink", start: base.addingTimeInterval(from + slot - 1), width: width) }
                }
            }
        }
    }
}

/// A still of the garden with live snow over its sky. Laid out 162 points tall and scaled
/// to the width it gets, so every iPhone shows the same picture.
struct GardenPicture: View {
    let wide: Bool
    let base: Date

    var body: some View {
        let width: CGFloat = wide ? 342 : 162
        GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                Image(wide ? "garden-medium" : "garden-small")
                    .resizable()
                    .interpolation(.none)
                    .frame(width: width, height: 162)
                Snow(base: base, width: width)
            }
            .frame(width: width, height: 162, alignment: .topLeading)
            .scaleEffect(geo.size.width / width, anchor: .topLeading)
        }
    }
}
