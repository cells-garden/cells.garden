import XCTest

/// Puts the Garden snow widget on the simulator's Home Screen. The workflow takes
/// screenshots while this runs and afterwards, so each stage can be looked at.
final class HomeScreenTests: XCTestCase {
    private let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() {
        continueAfterFailure = true
    }

    func testAddWidget() {
        let app = XCUIApplication()
        app.launch()   // once, so iOS learns about the widget
        sleep(4)
        XCUIDevice.shared.press(.home)
        sleep(2)

        // Touch and hold an empty spot until the icons jiggle.
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)).press(forDuration: 2.5)
        sleep(1)
        if !button("Add Widget").exists { tap(button("Edit"), "Edit") }
        tap(button("Add Widget"), "Add Widget")

        let search = board.searchFields.firstMatch
        if search.waitForExistence(timeout: 15) {
            search.tap()
            search.typeText("Garden snow")
        } else {
            log("no search field")
        }
        sleep(3)
        log("after the search")

        // The app's row in the results, then the button under its previews.
        let named = NSPredicate(format: "label CONTAINS[c] 'Garden snow'")
        let rows = [board.cells.matching(named).firstMatch,
                    board.cells.containing(named).firstMatch,
                    board.staticTexts.matching(named).firstMatch,
                    board.buttons.matching(named).firstMatch]
        if let row = rows.first(where: { $0.exists && $0.isHittable }) {
            row.tap()
        } else {
            log("no row for the app")
        }
        sleep(2)
        log("after the row")
        tap(button("Add Widget"), "Add Widget, in the gallery")
        sleep(2)
        tap(button("Done"), "Done")
        sleep(5)
        log("at the end")
    }

    private func button(_ label: String) -> XCUIElement {
        board.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", label)).firstMatch
    }

    private func tap(_ element: XCUIElement, _ name: String) {
        if element.waitForExistence(timeout: 10) {
            element.tap()
        } else {
            log("no \(name)")
        }
        sleep(1)
    }

    /// The screen as the test sees it, for whoever reads the run's log.
    private func log(_ title: String) {
        print("=== \(title) ===\n\(board.debugDescription)")
    }
}
