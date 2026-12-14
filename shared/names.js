// SPDX-License-Identifier: AGPL-3.0-or-later
// Common U.S. given names and surnames, used by the text scrubber to catch names
// a reporter types without a title in front ("Maria Lopez said ...") — including
// lowercase. These are the most common names drawn from public-domain U.S. data
// (Social Security given names; Census surnames), which are facts, not a dataset we
// redistribute. The list is intentionally broad for recall; the scrubber's own
// guards (two dictionary hits, place/agency/common-word exclusions) keep precision,
// and human reviewers still check every report. Add names freely — a longer list
// only improves recall.

const words = (s) => new Set(s.trim().split(/\s+/));

// Given (first) names — common across eras and the communities Common Front serves.
export const GIVEN = words(`
james john robert michael william david richard joseph thomas charles christopher daniel
matthew anthony mark donald steven paul andrew joshua kenneth kevin brian george timothy
ronald jason edward jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin
scott brandon benjamin samuel gregory frank alexander raymond patrick jack dennis jerry
tyler aaron jose adam nathan henry douglas zachary peter kyle walter ethan jeremy harold
keith roger noah gerald christian austin dylan jordan carlos juan luis miguel angel jesus
marco mario pedro jorge oscar victor hector antonio alejandro francisco manuel ricardo
rafael fernando sergio andres diego sebastian mateo santiago emmanuel ali omar mohammed
ahmed hassan ibrahim yusuf abdul wei jun hiro kenji minh phuc
mary patricia jennifer linda elizabeth barbara susan jessica sarah karen nancy lisa
margaret betty sandra ashley dorothy kimberly emily donna michelle carol amanda melissa
deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley anna brenda
pamela nicole helen samantha katherine christine debra rachel carolyn janet catherine
maria heather diane olivia julie joyce victoria kelly christina joan evelyn lauren judith
megan andrea cheryl hannah jacqueline martha gloria teresa ann sara madison frances
kathryn janice jean abigail alice sophia denise amber danielle brittany diana natalie
sofia isabella camila valentina gabriela daniela mariana lucia carmen rosa elena ana
luz guadalupe fatima aisha mei ling yan priya sanjana
`);

// Surnames (family names) — U.S. Census most common, with widely held names from the
// Latino, Asian, Black, and immigrant communities the app serves.
export const SURNAME = words(`
smith johnson williams brown jones garcia miller davis rodriguez martinez hernandez lopez
gonzalez wilson anderson thomas taylor moore jackson martin lee perez thompson white
harris sanchez clark ramirez lewis robinson walker young allen king wright scott torres
nguyen hill flores green adams nelson baker hall rivera campbell mitchell carter roberts
gomez phillips evans turner diaz parker cruz edwards collins reyes stewart morris morales
murphy cook rogers gutierrez ortiz morgan cooper peterson bailey reed kelly howard ramos
kim cox ward richardson watson brooks chavez wood bennett gray mendoza ruiz hughes price
alvarez castillo sanders patel myers long ross foster jimenez powell jenkins perry russell
sullivan bell coleman butler henderson barnes gonzales fisher vasquez simmons romero jordan
patterson alexander hamilton graham reynolds griffin wallace moreno west cole hayes bryant
herrera gibson ellis tran medina aguilar stevens murray ford castro marshall owens harrison
fernandez mcdonald woods washington kennedy wells vargas henry chen freeman webb tucker
guzman burns crawford olson simpson porter hunter gordon mendez silva shaw snyder mason
dixon munoz hunt hicks holmes palmer wagner black robertson boyd rose stone salazar fox
warren mills meyer rice schmidt garza daniels ferguson nichols stephens soto weaver ryan
gardner payne grant dunn kelley spencer hawkins arnold pierce vazquez hansen peters santos
hart bradley knight elliott cunningham duncan armstrong hudson carroll lane riley andrews
alvarado ray delgado berry perkins hoffman johnston matthews pena richards contreras willis
carpenter lawrence sandoval guerrero george chapman rios estrada ortega watkins greene nunez
wheeler valdez harper burke larson santiago maldonado morrison franklin dominguez carr
lawson jacobs obrien lynch singh vega bishop montgomery oliver jensen harvey williamson
gilbert dean sims espinoza howell li wong reid hanson le mccoy garrett burton fuller wang
weber welch nash cohen gallagher patel shah kumar khan ahmed ali hassan park choi yang
zhang liu huang wu yoon jang pham
`);
