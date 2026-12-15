import SwiftUI

/// A shell for the widget. It shows the same two pictures, so the fonts can be checked
/// without leaving the app. The real test is the widget on the Home Screen.
@main
struct SnowTestApp: App {
    private let started = Date().addingTimeInterval(-60)

    var body: some Scene {
        WindowGroup {
            VStack(alignment: .leading, spacing: 20) {
                Text("Garden snow test")
                    .font(.title2.bold())
                GardenPicture(wide: true, base: started)
                    .frame(width: 342, height: 162)
                    .clipShape(RoundedRectangle(cornerRadius: 22))
                GardenPicture(wide: false, base: started)
                    .frame(width: 162, height: 162)
                    .clipShape(RoundedRectangle(cornerRadius: 22))
                Text("The snow above runs inside the app. For the real test, touch and hold the Home Screen, tap Edit, then Add Widget, and pick Garden snow.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color(red: 0.078, green: 0.094, blue: 0.102))
            .preferredColorScheme(.dark)
        }
    }
}
