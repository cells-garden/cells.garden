import SwiftUI
import WidgetKit

struct SnowEntry: TimelineEntry {
    let date: Date
}

struct SnowProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnowEntry { SnowEntry(date: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (SnowEntry) -> Void) {
        completion(SnowEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SnowEntry>) -> Void) {
        // The snow needs no refresh: its loop closes every 60 s. Refresh only for new garden data.
        completion(Timeline(entries: [SnowEntry(date: Date())], policy: .after(Date().addingTimeInterval(3600))))
    }
}

struct SnowWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: SnowEntry

    var body: some View {
        GardenPicture(wide: family != .systemSmall, base: entry.date.addingTimeInterval(-60))
    }
}

struct GardenSnowWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "GardenSnow", provider: SnowProvider()) { entry in
            SnowWidgetView(entry: entry)
                .containerBackground(Color(red: 0.118, green: 0.137, blue: 0.145), for: .widget)
        }
        .configurationDisplayName("Garden snow")
        .description("A garden where the snow keeps falling.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

@main
struct GardenSnowBundle: WidgetBundle {
    var body: some Widget {
        GardenSnowWidget()
    }
}
