import { Component, ChangeDetectionStrategy } from '@angular/core';
import { COURSES } from './teaching.data';

@Component({
    selector: 'app-teaching',
    templateUrl: './teaching.component.html',
    styleUrls: ['./teaching.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TeachingComponent {
  readonly courses = COURSES;
}
